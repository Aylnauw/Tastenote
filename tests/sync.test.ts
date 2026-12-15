import { mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { swapText } from "../mcp/src/lock";
import { emptyHistory, type History, record, takeOutside, undo } from "../src/board/model/history";
import { addReply } from "../src/board/model/thread";
import type { BoardNode, CommentData, InboxItem, MediaData } from "../src/board/types";
import { type ChangeRecord, entriesOf } from "../src/store/changes";
import { loadBoard, seedDemo } from "../src/store/boards";
import type { BoardState } from "../src/store/live";
import { parseBoard, type Raw } from "../src/store/merge";
import { createSync, type Held, savedText } from "../src/store/sync";
import { nodeFs } from "./nodeFs";

// The open board (a stand-in for the React part) and another writer on one real folder.

const DEMO = "Motion refs, Dec";
let dir: string;
let root: string;
const at = (f: string) => join(root, DEMO, f);
const raws = async () => parseBoard(await readFile(at("board.json"), "utf8"))!.nodes as (Raw & { data: Raw; position: Raw })[];
async function outside(edit: (nodes: Raw[]) => Raw[]) {
  const text = await readFile(at("board.json"), "utf8");
  const b = parseBoard(text)!;
  expect((await swapText(at("board.json"), text, `${JSON.stringify({ ...b, nodes: edit(b.nodes as Raw[]) }, null, 2)}\n`)).ok).toBe(true);
}
const note = (id: string, text: string): Raw => ({ id, position: { x: 900, y: 900 }, width: 184, height: 184, type: "memo", data: { text, author: "Claude" } });
const change = (id: string, patch: Raw) => (ns: Raw[]) => ns.map((n) => (n.id === id ? { ...n, ...patch, data: n.data ? { ...(n.data as Raw), ...(patch.data as Raw) } : n.data } : n));

async function open() {
  const fs = nodeFs(root);
  const b = await loadBoard(fs, DEMO);
  const s = {
    state: { nodes: b.nodes, edges: b.edges } as BoardState,
    history: emptyHistory() as History<BoardState>,
    held: null as Held | null,
    closed: false,
    frozen: false,
    applied: 0,
    inbox: b.inbox as InboxItem[],
    changes: [] as ChangeRecord[],
    fresh: [] as ChangeRecord[],
  };
  let clock = 0;
  const rec = () => { s.history = record(s.history, { value: s.state, key: savedText(s.state) }, (clock += 1000)); };
  rec();
  const sync = createSync(fs, b, {
    get: () => s.state,
    holds: () => s.held,
    frozen: () => s.frozen,
    inbox: (i) => { s.inbox = i; },
    transcripts: () => {},
    changes: (all, fresh) => { s.changes = all; s.fresh = fresh; },
    apply(cards, board) {
      if (s.closed) return false;
      s.applied++;
      s.history = takeOutside(s.history, cards, board, savedText, (clock += 1000));
      s.state = board ? board(cards ? cards(s.state) : s.state) : cards!(s.state);
      rec();
      return true;
    },
    replace(state) {
      if (s.closed) return false;
      s.state = state;
      rec();
      return true;
    },
  });
  const edit = (id: string, f: (n: BoardNode) => BoardNode, step = true) => {
    s.state = { ...s.state, nodes: s.state.nodes.map((n) => (n.id === id ? f(n) : n)) };
    if (step) rec();
  };
  const setText = (id: string, text: string, step = true) => edit(id, (n) => ({ ...n, data: { ...n.data, text } }) as BoardNode, step);
  const back = () => { const r = undo(s.history)!; s.history = r.history; s.state = r.apply; };
  const node = (id: string) => s.state.nodes.find((n) => n.id === id) as (BoardNode & { data: Record<string, unknown> }) | undefined;
  const card = (file: string) => s.state.nodes.find((n) => n.type === "media" && n.data.file === file)!.data as MediaData;
  const revert = (c: ChangeRecord) => { const r = sync.revert(s.state, c); s.state = r.state; rec(); return r; };
  return { s, sync, revert, edit, setText, back, node, card };
}

/** An image card of the demo board that has an md. */
async function aCard() {
  for (const n of await raws()) if (n.type === "media" && !(n.file as string).endsWith(".md")) return { id: n.id as string, file: n.file as string };
  throw new Error("no card");
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tastenote-sync-"));
  root = join(dir, "References");
  await seedDemo(nodeFs(root));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("a page's picture", () => {
  it("reaches a card whose md is not saved yet, without calling it missing", async () => {
    const t = await open();
    const link: BoardNode = { id: "media-99", type: "media", position: { x: 0, y: 0 }, data: { kind: "Link", name: "a.example", file: "a.example.md", src: "", tw: 280, ar: 0.75, verdict: null, source: "https://a.example/" } };
    t.s.state = { ...t.s.state, nodes: [...t.s.state.nodes, link] };
    await mkdir(at(".thumbs"), { recursive: true });
    await writeFile(at(".thumbs/a.example.md.png"), "picture");
    await t.sync.pull();
    const card = t.node("media-99")!.data;
    expect(card.missing).toBeUndefined();
    expect(card.src).toContain("a.example.md.png");
    expect(card.fit).toBe(true);
  });
});

describe("board.json changed outside", () => {
  it("shows, is one undo step, and the undo is saved", async () => {
    const o = await open();
    await outside((ns) => [...ns, note("memo-c1", "hi")]);
    await o.sync.pull();
    expect(o.node("memo-c1")?.data.text).toBe("hi");
    const before = await readFile(at("board.json"), "utf8");
    await o.sync.save();
    expect(await readFile(at("board.json"), "utf8")).toBe(before);
    o.back();
    expect(o.node("memo-c1")).toBeUndefined();
    await o.sync.save();
    expect((await raws()).some((n) => n.id === "memo-c1")).toBe(false);
  });

  it("a pull with nothing new leaves the screen alone", async () => {
    const o = await open();
    const was = o.s.state;
    await o.sync.pull();
    expect(o.s.state).toBe(was);
    expect(o.s.applied).toBe(0);
  });

  it("a save that meets an outside change keeps both and shows both", async () => {
    const o = await open();
    await outside((ns) => [...ns, note("memo-c1", "hi")]);
    o.setText("memo", "mine");
    await o.sync.save();
    expect(o.node("memo-c1")).toBeDefined();
    expect(o.node("memo")?.data.text).toBe("mine");
    expect((await raws()).find((n) => n.id === "memo")?.data.text).toBe("mine");
    expect((await raws()).some((n) => n.id === "memo-c1")).toBe(true);
  });

  it("a board closed during the save never takes the outside items away later", async () => {
    const o = await open();
    await outside((ns) => [...ns, note("memo-c1", "hi")]);
    o.setText("memo", "one");
    o.s.closed = true;
    await o.sync.save();
    o.setText("memo", "two");
    await o.sync.save();
    const ns = await raws();
    expect(ns.some((n) => n.id === "memo-c1")).toBe(true);
    expect(ns.find((n) => n.id === "memo")?.data.text).toBe("two");
  });

  it("save and pull asked for at once run one after the other", async () => {
    const o = await open();
    await outside((ns) => [...ns, note("memo-c1", "hi")]);
    o.setText("memo", "mine");
    await Promise.all([o.sync.pull(), o.sync.save(), o.sync.pull(), o.sync.save()]);
    expect((await raws()).filter((n) => n.id === "memo-c1")).toHaveLength(1);
    expect((await raws()).find((n) => n.id === "memo")?.data.text).toBe("mine");
  });

  it("a dragged note keeps its place, and the drop wins", async () => {
    const o = await open();
    o.s.held = { item: (id, u) => id === "memo" && u === "place" };
    o.edit("memo", (n) => ({ ...n, position: { x: 1, y: 1 } }), false);
    await outside((ns) => change("memo", { position: { x: 700, y: 700 }, data: { text: "new words" } })([...ns, note("memo-c1", "hi")]));
    await o.sync.pull();
    expect(o.node("memo")?.position).toEqual({ x: 1, y: 1 });
    expect(o.node("memo")?.data.text).toBe("new words");
    expect(o.sync.owed()).toBe(true);
    o.edit("memo", (n) => ({ ...n, position: { x: 2, y: 2 } }));
    o.s.held = null;
    await o.sync.pull();
    expect(o.sync.owed()).toBe(false);
    expect(o.node("memo")?.position).toEqual({ x: 2, y: 2 });
    await o.sync.save();
    expect((await raws()).find((n) => n.id === "memo")?.position).toEqual({ x: 2, y: 2 });
  });

  it("⌘Z after an outside change during a drag undoes only the drag", async () => {
    const o = await open();
    const from = o.node("memo")!.position;
    o.s.held = { item: (id, u) => id === "memo" && u === "place" };
    o.edit("memo", (n) => ({ ...n, position: { x: 1, y: 1 } }), false);
    // What the board does while a drag is on: nothing is recorded but the outside step.
    const cur = o.s.history;
    await outside((ns) => [...ns, note("memo-c1", "hi")]);
    await o.sync.pull();
    expect(o.s.history.past.length).toBeGreaterThan(cur.past.length);
    o.s.held = null;
    o.edit("memo", (n) => ({ ...n, position: { x: 2, y: 2 } }));
    const steps = o.s.history.past.map((p) => p.value);
    expect(steps.some((v) => v.nodes.some((n) => n.id === "memo-c1") && v.nodes.find((n) => n.id === "memo")!.position === from)).toBe(true);
  });

  it("the note lost interest: a held change nobody overrode comes in when the hold ends", async () => {
    const o = await open();
    o.s.held = { item: (id, u) => id === "memo" && u.startsWith("data.") };
    await outside(change("memo", { data: { text: "Claude's" } }));
    const was = o.node("memo")!.data.text;
    await o.sync.pull();
    expect(o.node("memo")!.data.text).toBe(was);
    o.s.held = null;
    await o.sync.pull();
    expect(o.node("memo")!.data.text).toBe("Claude's");
  });

  it("a board.json that is broken, or a folder that is gone, changes nothing on screen", async () => {
    const o = await open();
    const was = o.s.state;
    await writeFile(at("board.json"), "{ half");
    await o.sync.pull();
    expect(o.s.state).toBe(was);
    await rm(join(root, DEMO), { recursive: true });
    await o.sync.pull();
    expect(o.s.state).toBe(was);
  });

  it("nothing is read into a frozen board", async () => {
    const o = await open();
    await outside((ns) => [...ns, note("memo-c1", "hi")]);
    o.s.frozen = true;
    await o.sync.pull();
    expect(o.s.applied).toBe(0);
  });
});

describe("a card's md changed outside", () => {
  const md = (verdict: string, reason: string) => `---\nkind: "Image"\nverdict: "${verdict}"\nreason: "${reason}"\ntags: [a]\n---\nbody\n`;

  it("shows, and ⌘Z never takes it back", async () => {
    const { file } = await aCard();
    const o = await open();
    o.setText("memo", "one");
    await o.sync.save();
    await writeFile(at(`${file}.md`), md("dislike", "from the editor"));
    await o.sync.pull();
    expect(o.card(file)).toMatchObject({ verdict: "dislike", reason: "from the editor", note: "body\n" });
    o.back();
    expect(o.node("memo")?.data.text).not.toBe("one");
    expect(o.card(file)).toMatchObject({ verdict: "dislike", reason: "from the editor" });
    await o.sync.save();
    expect(await readFile(at(`${file}.md`), "utf8")).toBe(md("dislike", "from the editor"));
  });

  it("the field the user just changed stays, the others come in, and both are saved", async () => {
    const { id, file } = await aCard();
    const o = await open();
    o.edit(id, (n) => ({ ...n, data: { ...n.data, reason: "mine" } }) as BoardNode);
    await writeFile(at(`${file}.md`), md("dislike", "theirs"));
    await o.sync.pull();
    expect(o.card(file)).toMatchObject({ verdict: "dislike", reason: "mine" });
    await o.sync.save();
    const text = await readFile(at(`${file}.md`), "utf8");
    expect(text).toContain('reason: "mine"');
    expect(text).toContain('verdict: "dislike"');
    expect(text).toContain("tags: [a]");
  });

});

describe("files changed outside", () => {
  it("a new file shows in the Inbox, a lost original marks its card, and it heals", async () => {
    const { file } = await aCard();
    const o = await open();
    await writeFile(at("new.png"), "x");
    const bytes = await readFile(at(file));
    await unlink(at(file));
    await o.sync.pull();
    expect(o.s.inbox.some((i) => i.file === "new.png")).toBe(true);
    expect(o.card(file).missing).toBe(true);
    await writeFile(at(file), bytes);
    await o.sync.pull();
    expect(o.card(file).missing).toBeUndefined();
  });

  it("a card Claude adds with a file has its picture and md values at once", async () => {
    const o = await open();
    await writeFile(at("c.png"), "x");
    await writeFile(at("c.png.md"), '---\nkind: "Image"\nsource: "https://x.test"\n---\n');
    await outside((ns) => [...ns, { id: "media-c1", position: { x: 0, y: 0 }, type: "media", file: "c.png", tw: 200, ar: 1 }]);
    o.setText("memo", "mine");
    await o.sync.save();
    expect(o.card("c.png")).toMatchObject({ source: "https://x.test" });
    expect(o.card("c.png").missing).toBeUndefined();
    expect(o.card("c.png").src).toContain("c.png");
  });
});

describe("Claude's changes", () => {
  /** One tool call: the record first, then the board, as the MCP server writes them. */
  async function claude(tool: ChangeRecord["tool"], n: number, edit: (nodes: Raw[]) => Raw[]) {
    const before = parseBoard(await readFile(at("board.json"), "utf8"))!;
    const after = { ...before, nodes: edit(before.nodes as Raw[]) };
    const c: ChangeRecord = { version: 1, id: `20261213-10000${n}-aaaaaa`, at: `2026-12-13T10:00:0${n}.000Z`, tool, items: entriesOf(before, after) };
    await mkdir(at(".changes"), { recursive: true });
    await writeFile(at(`.changes/${c.id}.json`), JSON.stringify(c));
    await outside(edit);
    return c;
  }

  it("undo restores board.json byte for byte, is one step, and ⌘Z brings the change back", async () => {
    const o = await open();
    const start = await readFile(at("board.json"), "utf8");
    await o.sync.pull();
    const c = await claude("add_items", 1, (ns) => [...ns, note("memo-c1", "hi"), note("memo-c2", "ho")]);
    const after = await readFile(at("board.json"), "utf8");
    await o.sync.pull();
    expect(o.s.fresh.map((x) => x.id)).toEqual([c.id]);
    expect(o.revert(o.s.fresh[0])).toMatchObject({ changed: true, kept: [] });
    await o.sync.save();
    expect(await readFile(at("board.json"), "utf8")).toBe(start);
    o.back();
    await o.sync.save();
    expect(await readFile(at("board.json"), "utf8")).toBe(after);
  });

  it.each(["update_items", "remove_items"] as const)("undo of %s after a restart restores board.json byte for byte", async (tool) => {
    const start = await readFile(at("board.json"), "utf8");
    await claude(tool, 1, tool === "update_items" ? change("memo", { position: { x: 5, y: 6 }, data: { text: "Claude's" } }) : (ns) => ns.filter((n) => n.id !== "memo"));
    const o = await open();
    await o.sync.pull();
    expect(o.s.fresh).toEqual([]);
    expect(o.s.changes).toHaveLength(1);
    expect(o.revert(o.s.changes[0]).changed).toBe(true);
    await o.sync.save();
    if (tool === "update_items") expect(await readFile(at("board.json"), "utf8")).toBe(start);
    else expect(parseBoard(await readFile(at("board.json"), "utf8"))!.nodes).toEqual(parseBoard(start)!.nodes);
  });

  it("undo after the user wrote in Claude's note keeps the note and says so", async () => {
    const o = await open();
    await o.sync.pull();
    await claude("add_items", 1, (ns) => [...ns, note("memo-c1", "hi"), note("memo-c2", "ho")]);
    await o.sync.pull();
    o.setText("memo-c1", "hi, and mine");
    expect(o.revert(o.s.changes[0]).kept).toEqual([{ id: "memo-c1", why: "edited" }]);
    await o.sync.save();
    const ns = await raws();
    expect(ns.find((n) => n.id === "memo-c1")?.data.text).toBe("hi, and mine");
    expect(ns.some((n) => n.id === "memo-c2")).toBe(false);
  });

  it("undo keeps a card of Claude's the user has judged", async () => {
    const o = await open();
    await o.sync.pull();
    await claude("add_items", 1, (ns) => [...ns, { id: "media-c1", position: { x: 900, y: 0 }, type: "media", file: "IMG_6837.jpg", tw: 280, ar: 0.75 }]);
    await o.sync.pull();
    expect(o.sync.left(o.s.state, o.s.changes)).toEqual(["yes"]);
    o.s.state = { ...o.s.state, nodes: o.s.state.nodes.map((n) => (n.id === "media-c1" ? ({ ...n, data: { ...n.data, verdict: "like" } } as BoardNode) : n)) };
    expect(o.sync.left(o.s.state, o.s.changes)).toEqual([{ kept: 1 }]);
    expect(o.revert(o.s.changes[0])).toMatchObject({ changed: false, kept: [{ id: "media-c1", why: "edited" }] });
  });
  it("undo keeps a card of Claude's the user has pinned", async () => {
    const o = await open();
    await o.sync.pull();
    await claude("add_items", 1, (ns) => [...ns, { id: "media-c1", position: { x: 900, y: 0 }, type: "media", file: "IMG_6837.jpg", tw: 280, ar: 0.75 }]);
    await o.sync.pull();
    expect(o.sync.left(o.s.state, o.s.changes)).toEqual(["yes"]);
    o.s.state = { ...o.s.state, nodes: o.s.state.nodes.map((n) => (n.id === "media-c1" ? ({ ...n, data: { ...n.data, pins: [{ id: "p-a", kind: "steal", text: "this" }] } } as BoardNode) : n)) };
    expect(o.sync.left(o.s.state, o.s.changes)).toEqual([{ kept: 1 }]);
    expect(o.revert(o.s.changes[0])).toMatchObject({ changed: false, kept: [{ id: "media-c1", why: "edited" }] });
  });

  it("records that are broken or named wrong are passed over", async () => {
    const o = await open();
    await claude("add_items", 1, (ns) => [...ns, note("memo-c1", "hi")]);
    await writeFile(at(".changes/20261213-100002-bbbbbb.json"), "{");
    await writeFile(at(".changes/notes.json"), "{}");
    await o.sync.pull();
    expect(o.s.changes).toHaveLength(1);
  });
});

describe("a thread", () => {
  const claudes = { id: "r-c", author: "Claude", text: "두 프레임이면 충분해요", at: "2026-12-13T10:00:00.000Z" };
  const said = (n?: { data: Record<string, unknown> }) => ((n?.data.replies ?? []) as { text: string }[]).map((r) => r.text);

  it("the user and Claude reply at the same moment: both replies are on disk and on screen", async () => {
    const o = await open();
    o.edit("comment", (n) => ({ ...n, data: addReply(n.data as CommentData, "Aylyn", "mine", new Date("2026-12-13T10:00:01.000Z")) }) as BoardNode);
    await outside(change("comment", { data: { replies: [claudes] } }));
    await o.sync.save();
    expect(said((await raws()).find((n) => n.id === "comment"))).toEqual([claudes.text, "mine"]);
    expect(said(o.node("comment"))).toEqual([claudes.text, "mine"]);
    // ⌘Z takes back what came last; the user's own words are not lost with it.
    o.back();
    expect(said(o.node("comment"))).toEqual(["mine"]);
  });

  it("the other way round: Claude's reply shows first, the user answers, both stay", async () => {
    const o = await open();
    await outside(change("comment", { data: { replies: [claudes] } }));
    await o.sync.pull();
    expect(said(o.node("comment"))).toEqual([claudes.text]);
    o.edit("comment", (n) => ({ ...n, data: { ...addReply(n.data as CommentData, "Aylyn", "ok"), resolved: true } }) as BoardNode);
    await o.sync.save();
    expect((await raws()).find((n) => n.id === "comment")!.data).toMatchObject({ resolved: true, replies: [claudes, { text: "ok" }] });
  });
});

describe("restoring an older version", () => {
  const all = async () => {
    const out: Record<string, string> = {};
    for (const f of (await readdir(join(root, DEMO))).sort()) if (f === "board.json" || f.endsWith(".md")) out[f] = await readFile(at(f), "utf8");
    return out;
  };
  const version = async () => {
    const { "board.json": board, ...md } = await all();
    return { board, md: new Map(Object.entries(md)) };
  };

  it("a whole board equals that version byte for byte, and one undo returns to the state before", async () => {
    const c = await aCard();
    // Hand formatting and an item the app cannot read must come back as they were.
    await outside((ns) => [...ns, { id: "future", type: "hologram", beam: 1 }]);
    await writeFile(at(`${c.file}.md`), "---\nreason: 'by hand'   # why\ntags: [a,  b]\n---\n메모\n");
    const old = await version();
    const o = await open();
    o.setText("memo", "newer words");
    o.edit(c.id, (n) => ({ ...n, position: { x: 5, y: 5 }, data: { ...n.data, reason: "newer reason", verdict: "like" } }) as BoardNode);
    await o.sync.save();
    await outside((ns) => [...ns.filter((n) => n.id !== "psd"), note("memo-c9", "later")]);
    await o.sync.pull();
    const before = await all();

    expect(await o.sync.restore(old)).toBe("done");
    expect(await all()).toEqual({ ...old.md.size ? Object.fromEntries(old.md) : {}, "board.json": old.board });
    expect(o.node("memo-c9")).toBeUndefined();
    expect(o.node("psd")).toBeDefined();
    expect(o.card(c.file).note).toBe("메모\n");
    // Nothing is owed: a save and a pull change nothing.
    const shown = o.s.state;
    await o.sync.save();
    await o.sync.pull();
    expect(o.s.state).toBe(shown);
    expect((await all())["board.json"]).toBe(old.board);

    o.back();
    await o.sync.save();
    const after = await all();
    expect(JSON.parse(after["board.json"])).toEqual(JSON.parse(before["board.json"]));
    expect(o.node("memo")?.data.text).toBe("newer words");
    expect(o.card(c.file)).toMatchObject({ reason: "newer reason", verdict: "like" });
    expect(after[`${c.file}.md`]).toContain("newer reason");
  });

  it("one item comes back alone", async () => {
    const c = await aCard();
    const old = await version();
    const was = (await raws()).find((n) => n.id === c.id)!;
    const o = await open();
    o.setText("memo", "stays new");
    o.edit(c.id, (n) => ({ ...n, position: { x: 5, y: 5 }, data: { ...n.data, reason: "newer" } }) as BoardNode);
    await o.sync.save();
    expect(await o.sync.restore(old, c.id)).toBe("done");
    expect((await raws()).find((n) => n.id === c.id)).toEqual(was);
    expect(await readFile(at(`${c.file}.md`), "utf8")).toBe(old.md.get(`${c.file}.md`));
    expect(o.node("memo")?.data.text).toBe("stays new");
    expect(await o.sync.restore(old, c.id)).toBe("same");
    o.back();
    await o.sync.save();
    expect((await raws()).find((n) => n.id === c.id)!.position).toEqual({ x: 5, y: 5 });
  });

  it("an item deleted since returns, on the canvas where it was when its frame is gone", async () => {
    const old = await version();
    const o = await open();
    const vid = (await raws()).find((n) => n.id === "vid")!;
    const frame = (await raws()).find((n) => n.id === vid.parentId)!;
    o.s.state = { nodes: o.s.state.nodes.filter((n) => n.id !== "vid" && n.id !== "frame").map((n) => { const { parentId: _p, ...r } = n; return r as BoardNode; }), edges: [] };
    await o.sync.save();
    expect(await o.sync.restore(old, "vid")).toBe("done");
    const back = (await raws()).find((n) => n.id === "vid")!;
    expect(back.parentId).toBeUndefined();
    expect(back.position).toEqual({ x: (vid.position.x as number) + (frame.position.x as number), y: (vid.position.y as number) + (frame.position.y as number) });
    expect(await o.sync.restore(old, "nothing")).toBe("missing");
  });

  it("one undo also brings back the words of a card that was off the board", async () => {
    const c = await aCard();
    await writeFile(at(`${c.file}.md`), "---\nkind: \"Image\"\nreason: \"old words\"\n---\n");
    const old = await version();
    const o = await open();
    o.edit(c.id, (n) => ({ ...n, data: { ...n.data, reason: "NEW WORDS" } }) as BoardNode);
    await o.sync.save();
    const newer = await readFile(at(`${c.file}.md`), "utf8");
    o.s.state = { nodes: o.s.state.nodes.filter((n) => n.id !== c.id), edges: o.s.state.edges };
    o.setText("memo", "a step");
    await o.sync.save();
    expect(await o.sync.restore(old)).toBe("done");
    expect(await readFile(at(`${c.file}.md`), "utf8")).toContain("old words");
    o.back();
    await o.sync.save();
    expect(await readFile(at(`${c.file}.md`), "utf8")).toBe(newer);
    // And forward again.
    const { redo } = await import("../src/board/model/history");
    const r = redo(o.s.history)!;
    o.s.history = r.history;
    o.s.state = r.apply;
    await o.sync.save();
    expect(await readFile(at(`${c.file}.md`), "utf8")).toContain("old words");
  });

  it("what Claude wrote just before is on screen first, so undo keeps it", async () => {
    const old = await version();
    const o = await open();
    await outside((ns) => [...ns, note("memo-late", "Claude, just now")]);
    expect(await o.sync.restore(old)).toBe("done");
    expect(o.node("memo-late")).toBeUndefined();
    o.back();
    await o.sync.save();
    expect((await raws()).some((n) => n.id === "memo-late")).toBe(true);
  });

  it("a card whose original is gone shows as missing", async () => {
    const c = await aCard();
    const old = await version();
    await unlink(at(c.file));
    await unlink(at(`${c.file}.md`));
    await outside((ns) => ns.filter((n) => n.id !== c.id));
    const o = await open();
    expect(await o.sync.restore(old)).toBe("done");
    expect(o.card(c.file).missing).toBe(true);
    expect(await readFile(at(`${c.file}.md`), "utf8")).toBe(old.md.get(`${c.file}.md`));
  });

  it("undoing a restore that made a card's md again takes that md away, so it is not an Inbox link (item 3)", async () => {
    const c = await aCard();
    const old = await version();
    await unlink(at(c.file));
    await unlink(at(`${c.file}.md`));
    await outside((ns) => ns.filter((n) => n.id !== c.id));
    const o = await open();
    expect(await o.sync.restore(old)).toBe("done");
    expect(await readFile(at(`${c.file}.md`), "utf8")).toBe(old.md.get(`${c.file}.md`));
    o.back();
    await o.sync.save();
    expect(o.node(c.id)).toBeUndefined();
    expect(await readdir(at(""))).not.toContain(`${c.file}.md`);
    expect((await loadBoard(nodeFs(root), DEMO)).inbox.map((i) => i.file)).not.toContain(`${c.file}.md`);
    // Moved aside, not deleted.
    const kept = await readdir(at(".changes"));
    expect(kept.some((f) => f.endsWith(".undone"))).toBe(true);
    // Redo brings the card and its md back.
    const { redo } = await import("../src/board/model/history");
    const r = redo(o.s.history)!;
    o.s.history = r.history;
    o.s.state = r.apply;
    await o.sync.save();
    expect(await readFile(at(`${c.file}.md`), "utf8")).toBe(old.md.get(`${c.file}.md`));
  });

  it("a version whose board.json is broken is refused and changes nothing", async () => {
    const o = await open();
    const before = await all();
    expect(await o.sync.restore({ board: "{oops", md: new Map() })).toBe("broken");
    expect(await all()).toEqual(before);
  });
});

describe("pins across the app, the disk and a restore", () => {
  const pins = (o: Awaited<ReturnType<typeof open>>, file: string) => o.card(file).pins ?? [];
  const addTwo = async (file: string) => {
    const md = (await readFile(at(`${file}.md`), "utf8")).replace(/^pins:\n(  - .*\n)+/m, "");
    await writeFile(at(`${file}.md`), md.replace("---\n", '---\npins:\n  - {"id":"p-a","kind":"steal","text":"A"}\n  - {"id":"p-b","kind":"skip","text":"B"}\n'));
  };

  it("keeps an edit to one pin in the app and to another on disk", async () => {
    const card = await aCard();
    await addTwo(card.file);
    const o = await open();
    o.edit(card.id, (n) => ({ ...n, data: { ...n.data, pins: pins(o, card.file).map((p) => (p.id === "p-a" ? { ...p, text: "A from the app" } : p)) } }) as BoardNode);
    const md = await readFile(at(`${card.file}.md`), "utf8");
    await writeFile(at(`${card.file}.md`), md.replace('"text":"B"', '"text":"B from the editor"'));
    await o.sync.save();
    await o.sync.pull();
    const after = await readFile(at(`${card.file}.md`), "utf8");
    expect(after).toContain("A from the app");
    expect(after).toContain("B from the editor");
    expect(pins(o, card.file).map((p) => p.text)).toEqual(["A from the app", "B from the editor"]);
  });

  it("restoring an older version brings its pins back, byte for byte", async () => {
    const card = await aCard();
    await addTwo(card.file);
    const o = await open();
    const old = { board: await readFile(at("board.json"), "utf8"), md: new Map([[`${card.file}.md`, await readFile(at(`${card.file}.md`), "utf8")]]) };
    o.edit(card.id, (n) => {
      const { pins: _gone, ...data } = n.data as MediaData;
      return { ...n, data } as BoardNode;
    });
    await o.sync.save();
    expect(await readFile(at(`${card.file}.md`), "utf8")).not.toContain("pins:");
    expect(await o.sync.restore(old)).toBe("done");
    expect(await readFile(at(`${card.file}.md`), "utf8")).toBe(old.md.get(`${card.file}.md`));
    expect(pins(o, card.file).map((p) => p.text)).toEqual(["A", "B"]);
  });
});
