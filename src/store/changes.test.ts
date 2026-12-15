import { describe, expect, it } from "vitest";
import { duplicateSelected } from "../board/model/edit";
import type { BoardNode } from "../board/types";
import { type ChangeRecord, changeTitle, entriesOf, isChangeId, itemChange, keptText, newestFirst, parseChange, revertChange } from "./changes";
import { fromFiles, toFiles } from "./format";
import type { Raw, RawBoard } from "./merge";

const AT = "2026-12-13T10:00:00.000Z";
const ID = "20261213-100000-a1b2c3";
const mark = (made: boolean, change = ID) => ({ claude: { ...(made ? { made: true } : {}), change, at: AT } });
const memo = (id: string, text: string, extra: Raw = {}): Raw => ({ id, position: { x: 0, y: 0 }, width: 184, height: 184, type: "memo", data: { text, author: "Aylyn" }, ...extra });
const frame = (id: string, x: number, y: number, extra: Raw = {}): Raw => ({ id, position: { x, y }, width: 400, height: 300, type: "frame", data: { title: id }, ...extra });
const comment = (id: string, parentId: string): Raw => ({ id, position: { x: 5, y: 5 }, parentId, type: "comment", data: { author: "Aylyn", text: "why?" } });
const edge = (id: string, source: string, target: string, extra: Raw = {}): Raw => ({ id, source, target, sourceHandle: "r", targetHandle: "l", ...extra });
const board = (nodes: Raw[], edges: Raw[] = []): RawBoard => ({ version: 1, nodes, edges });
const rec = (tool: ChangeRecord["tool"], before: RawBoard, after: RawBoard, id = ID, at = AT): ChangeRecord => ({ version: 1, id, at, tool, items: entriesOf(before, after) });
const text = (b: RawBoard) => JSON.stringify(b, null, 2);
const node = (b: RawBoard, id: string) => (b.nodes as Raw[]).find((n) => n.id === id) as Raw & { data: Raw };
/** The board as the app holds it: loaded and written again. */
const reload = (b: RawBoard): RawBoard => {
  const r = fromFiles({ board: text(b), md: new Map(), files: new Set(), fileUrl: () => "" });
  return toFiles(r.nodes, r.edges).board as unknown as RawBoard;
};

const start = board([memo("a", "a"), memo("b", "b"), memo("c", "c")], [edge("e1", "a", "b")]);

describe("revertChange", () => {
  const added = board([...start.nodes as Raw[], memo("memo-c1", "hi", mark(true)), memo("memo-c2", "ho", mark(true))], [...start.edges as Raw[], edge("e-c1", "memo-c1", "a", mark(true))]);
  const updated = board(start.nodes.map((n) => ((n as Raw).id === "b" ? { ...memo("b", "Claude's words", mark(false)), position: { x: 50, y: 60 } } : n)) as Raw[], start.edges as Raw[]);
  const removed = board([memo("a", "a"), memo("c", "c")], []);

  it.each([["add_items", added], ["update_items", updated], ["remove_items", removed]] as const)("undo of %s restores the same text of board.json, also after a fresh load", (tool, after) => {
    const r = rec(tool, start, after);
    const stored = parseChange(JSON.stringify(r))!;
    for (const now of [after, reload(after)]) {
      const u = revertChange(now, stored);
      expect(u.changed).toBe(true);
      expect(u.kept).toEqual([]);
      expect(text(u.board)).toBe(text(start));
    }
  });

  it("undoing twice changes nothing more", () => {
    const r = rec("add_items", start, added);
    const u = revertChange(revertChange(added, r).board, r);
    expect(u).toMatchObject({ changed: false, kept: [] });
  });

  it("a note of Claude's the user wrote in stays and is named; the rest goes", () => {
    const now = structuredClone(added);
    node(now, "memo-c1").data.text = "hi, and mine";
    const u = revertChange(now, rec("add_items", start, added));
    expect(u.kept).toEqual([{ id: "memo-c1", why: "edited" }]);
    expect(node(u.board, "memo-c1").data.text).toBe("hi, and mine");
    expect(node(u.board, "memo-c2")).toBeUndefined();
  });

  it("a note the user only moved still goes", () => {
    const now = structuredClone(added);
    node(now, "memo-c1").position = { x: 999, y: 9 };
    expect(node(revertChange(now, rec("add_items", start, added)).board, "memo-c1")).toBeUndefined();
  });

  it("the user's newer words on their own note stay, the place goes back", () => {
    const now = structuredClone(updated);
    node(now, "b").data.text = "mine now";
    const u = revertChange(now, rec("update_items", start, updated));
    expect(u.kept).toEqual([{ id: "b", why: "edited" }]);
    expect(node(u.board, "b")).toMatchObject({ position: { x: 0, y: 0 }, data: { text: "mine now" }, claude: { change: ID } });
  });

  it("a note of Claude's with the user's arrow or comment stays", () => {
    const arrow = board(added.nodes as Raw[], [...(added.edges as Raw[]), edge("mine", "memo-c1", "b")]);
    expect(revertChange(arrow, rec("add_items", start, added)).kept).toEqual([{ id: "memo-c1", why: "attached" }]);
    const pinned = board([...(added.nodes as Raw[]), comment("comment-1", "memo-c2")], added.edges as Raw[]);
    expect(revertChange(pinned, rec("add_items", start, added)).kept).toEqual([{ id: "memo-c2", why: "attached" }]);
  });

  it("the user's item in Claude's frame stays at its place on the canvas", () => {
    const after = board([...(start.nodes as Raw[]), frame("frame-c1", 100, 200, mark(true))], start.edges as Raw[]);
    const now = structuredClone(after);
    Object.assign(node(now, "a"), { parentId: "frame-c1", position: { x: 10, y: 20 } });
    const u = revertChange(now, rec("add_items", start, after));
    expect(node(u.board, "frame-c1")).toBeUndefined();
    expect(node(u.board, "a")).toMatchObject({ position: { x: 110, y: 220 } });
    expect(node(u.board, "a").parentId).toBeUndefined();
  });

  it("undoing the removal of a note whose frame the user deleted since puts it back where it was on the board (item 8)", () => {
    const framed = board([{ ...memo("n", "in a frame"), parentId: "f", position: { x: 10, y: 20 } }, frame("f", 100, 200), memo("a", "a")]);
    // Claude removed the note; then the user deleted the frame.
    const claudeDid = board([frame("f", 100, 200), memo("a", "a")]);
    const r = parseChange(JSON.stringify(rec("remove_items", framed, claudeDid)))!;
    const now = board([memo("a", "a")]);
    const u = revertChange(now, r, [r]);
    expect(u.changed).toBe(true);
    expect(node(u.board, "n")).toMatchObject({ position: { x: 110, y: 220 } });
    expect(node(u.board, "n").parentId).toBeUndefined();
    // Frame still there: the note goes back into it as it was.
    const kept = revertChange(claudeDid, r, [r]);
    expect(node(kept.board, "n")).toMatchObject({ parentId: "f", position: { x: 10, y: 20 } });
  });

  it("a frame inside a frame: the note is put back at its place on the canvas too", () => {
    const deep = board([{ ...memo("n", "deep"), parentId: "inner", position: { x: 5, y: 6 } }, { ...frame("inner", 30, 40), parentId: "outer" }, frame("outer", 100, 200)]);
    const r = parseChange(JSON.stringify(rec("remove_items", deep, board([{ ...frame("inner", 30, 40), parentId: "outer" }, frame("outer", 100, 200)]))))!;
    expect(node(revertChange(board([]), r, [r]).board, "n")).toMatchObject({ position: { x: 135, y: 246 } });
  });

  it("a card of Claude's the user judged stays", () => {
    const card: Raw = { id: "media-c1", position: { x: 0, y: 0 }, type: "media", file: "a.png", tw: 280, ar: 0.75, ...mark(true) };
    const after = board([...(start.nodes as Raw[]), card], start.edges as Raw[]);
    const r = rec("add_items", start, after);
    expect(revertChange(after, r, [r], new Set(["media-c1"]))).toMatchObject({ changed: false, kept: [{ id: "media-c1", why: "edited" }] });
    expect(revertChange(after, r, [r]).changed).toBe(true);
  });

  it("the user's items Claude put in its frame stay where they are when the user had moved that frame", () => {
    const put = (f: { x: number; y: number }) => board([{ ...memo("a", "a", mark(false)), parentId: "frame-c1", position: { x: -50, y: -60 } }, memo("b", "b"), memo("c", "c"), frame("frame-c1", f.x, f.y, mark(true))], start.edges as Raw[]);
    const r = rec("add_items", start, put({ x: 50, y: 60 }));
    expect(text(revertChange(put({ x: 50, y: 60 }), r, [r]).board)).toBe(text(start));
    const u = revertChange(put({ x: 3050, y: 60 }), r, [r]);
    expect(u.kept).toEqual([]);
    expect(node(u.board, "a")).toEqual({ ...memo("a", "a"), position: { x: 3000, y: 0 } });
    // The frame itself stays when the user renamed it: their items stay in it.
    const named = put({ x: 3050, y: 60 });
    node(named, "frame-c1").data.title = "Mine";
    expect(node(revertChange(named, r, [r]).board, "a")).toMatchObject({ parentId: "frame-c1", position: { x: -50, y: -60 } });
  });

  it("a later change of Claude's does not count as the user's", () => {
    const later = structuredClone(added);
    Object.assign(node(later, "memo-c1"), { data: { text: "hi again", author: "Aylyn" }, ...mark(true, "20261213-100100-ffffff") });
    const first = rec("add_items", start, added);
    const second = rec("update_items", added, later, "20261213-100100-ffffff", "2026-12-13T10:01:00.000Z");
    expect(revertChange(later, first, [second, first])).toMatchObject({ kept: [] });
    expect(node(revertChange(later, first, [second, first]).board, "memo-c1")).toBeUndefined();
    expect(revertChange(later, first).kept).toEqual([{ id: "memo-c1", why: "edited" }]);
    // The later one first, then the earlier one: back to the start.
    const back = revertChange(revertChange(later, second, [second, first]).board, first, [second, first]);
    expect(text(back.board)).toBe(text(start));
  });

  it("an arrow does not come back without its ends", () => {
    const u = revertChange(board([memo("a", "a")]), rec("remove_items", board(start.nodes as Raw[], start.edges as Raw[]), board(start.nodes as Raw[], [])));
    expect(u).toMatchObject({ changed: false });
  });
});

describe("records", () => {
  it("only well-formed ids and records are read", () => {
    expect(isChangeId(ID)).toBe(true);
    for (const bad of ["../x", "20261213-100000-A1B2C3", `${ID}/..`, "", 3]) expect(isChangeId(bad)).toBe(false);
    expect(parseChange("{")).toBeNull();
    expect(parseChange(JSON.stringify({ ...rec("add_items", start, start), tool: "rm" }))).toBeNull();
    expect(parseChange(JSON.stringify({ ...rec("add_items", start, start), items: [{ id: 1 }] }))).toBeNull();
  });

  it("newest first, by time", () => {
    const [a, b] = [rec("add_items", start, start, "20261213-100000-ffffff", "2026-12-13T10:00:00.100Z"), rec("add_items", start, start, "20261213-100000-000000", "2026-12-13T10:00:00.900Z")];
    expect([a, b].sort(newestFirst)).toEqual([b, a]);
  });

  it("titles", () => {
    const add = (nodes: Raw[], edges: Raw[] = []) => changeTitle(rec("add_items", board([]), board(nodes, edges)));
    expect(add([memo("1", "")])).toBe("Claude added 1 note");
    expect(add([1, 2, 3, 4, 5].map((i) => memo(`${i}`, "")))).toBe("Claude added 5 notes");
    expect(add([memo("1", ""), memo("2", "")], [edge("e", "1", "2")])).toBe("Claude added 2 notes and 1 arrow");
    expect(add([memo("1", ""), frame("f", 0, 0), { id: "m", type: "media", file: "a.png" }])).toBe("Claude added 3 items");
    expect(add([{ id: "m", type: "media", file: "a.png" }, { id: "l", type: "media", file: "x.md" }])).toBe("Claude added 1 file and 1 link");
    expect(changeTitle(rec("update_items", start, board([memo("a", "z"), memo("b", "b"), memo("c", "c")], start.edges as Raw[])))).toBe("Claude changed 1 note");
    expect(changeTitle(rec("remove_items", start, board([memo("a", "a"), memo("b", "b")], start.edges as Raw[])))).toBe("Claude removed 1 note");
  });
});

describe("the mark", () => {
  it("survives load and save; a broken one is left out", () => {
    const b = board([memo("a", "a", mark(true)), memo("b", "b", { claude: { change: "../x", at: AT } })], [edge("e", "a", "b", mark(false))]);
    const r = reload(b);
    expect(node(r, "a").claude).toEqual({ made: true, change: ID, at: AT });
    expect(node(r, "b").claude).toBeUndefined();
    expect((r.edges as Raw[])[0].claude).toEqual({ change: ID, at: AT });
  });

  it("⌘D of Claude's note makes the user's own", () => {
    const n = { id: "memo-c1", type: "memo", position: { x: 0, y: 0 }, width: 184, height: 184, selected: true, data: { text: "hi", author: "Claude", ...mark(true) } } as BoardNode;
    const out = duplicateSelected([n]);
    expect(out[0].data.claude).toBeDefined();
    expect(out[1].data.claude).toBeUndefined();
  });
});

describe("words for the panel and the undo message", () => {
  it("say what changed on an item, and the words that were there", () => {
    const after = board([{ ...memo("b", "new", mark(false)), position: { x: 1, y: 1 }, data: { text: "new", author: "Aylyn", color: "purple" } }, memo("n1", "x", mark(true)), memo("n2", "y", mark(true))]);
    const r = rec("update_items", board([memo("b", "old")]), after);
    expect(itemChange(r, "b")).toEqual({ text: "Changed the place, text and color", was: "old" });
    expect(itemChange(r, "n1")).toEqual({ text: "Added this with 2 other items" });
    expect(itemChange(r, "nope")).toBeNull();
  });
  it("say what an undo had to leave", () => {
    expect(keptText(true, [])).toBeNull();
    expect(keptText(false, [])).toBe("Nothing left to undo");
    expect(keptText(true, [{ id: "a", why: "edited" }])).toBe("Undone, but 1 item you changed stayed");
    expect(keptText(false, [{ id: "a", why: "edited" }, { id: "b", why: "attached" }])).toBe("Not undone: 2 items you built on stayed");
  });
});

describe("Claude in a thread", () => {
  const reply = (id: string, author: string, text = id): Raw => ({ id, author, text, at: AT });
  const thread = (replies: Raw[], extra: Raw = {}, data: Raw = {}): Raw => ({ id: "t", position: { x: 5, y: 5 }, type: "comment", data: { author: "Aylyn", text: "why?", ...(replies.length ? { replies } : {}), ...data }, ...extra });
  const c1 = reply("c1", "Claude");

  it("undoing a reply takes back that reply only, what came after stays", () => {
    const before = board([thread([])]);
    const after = board([thread([c1], mark(false))]);
    const r = rec("reply_comment", before, after);
    expect(text(revertChange(after, r).board)).toBe(text(before));
    const later = board([thread([c1, reply("u", "Aylyn")], mark(false), { resolved: true })]);
    const back = revertChange(later, r);
    expect(node(back.board, "t").data).toMatchObject({ resolved: true, replies: [reply("u", "Aylyn")] });
    expect(back).toMatchObject({ changed: true, kept: [] });
    expect(revertChange(back.board, r).changed).toBe(false);
  });

  it("a thread Claude started goes with its own replies, but stays once the user is in it", () => {
    const mine = { ...thread([], mark(true)), data: { author: "Claude", text: "Shorter?", at: AT } };
    const started = rec("add_comment", board([]), board([mine]));
    expect(revertChange(board([mine]), started).board.nodes).toEqual([]);
    const answered = { ...mine, data: { ...mine.data, replies: [reply("u", "Aylyn")] } };
    expect(revertChange(board([answered]), started)).toMatchObject({ changed: false, kept: [{ id: "t", why: "edited" }] });
    const resolved = { ...mine, data: { ...mine.data, resolved: true } };
    expect(revertChange(board([resolved]), started).changed).toBe(false);
  });

  it("Claude's own comment does not hold its note back, the user's does", () => {
    const n = memo("n", "x", mark(true));
    const on = (data: Raw, extra: Raw = {}): Raw => ({ id: "t", position: { x: 1, y: 1 }, parentId: "n", type: "comment", data, ...extra });
    const added = rec("add_items", board([]), board([n]));
    expect(revertChange(board([n, on({ author: "Claude", text: "?" }, mark(true))]), added).changed).toBe(true);
    expect(revertChange(board([n, on({ author: "Claude", text: "?", replies: [reply("u", "Aylyn")] }, mark(true))]), added).changed).toBe(false);
    expect(revertChange(board([n, on({ author: "Aylyn", text: "?" })]), added).changed).toBe(false);
  });

  it("is said in words, and the records are read back", () => {
    const r = rec("reply_comment", board([thread([])]), board([thread([c1], mark(false))]));
    expect(changeTitle(r)).toBe("Claude replied to a comment");
    expect(itemChange(r, "t")).toEqual({ text: "Replied" });
    const a = rec("add_comment", board([]), board([thread([], mark(true))]));
    expect(changeTitle(a)).toBe("Claude added a comment");
    expect(parseChange(JSON.stringify(r))).toEqual(r);
    expect(parseChange(JSON.stringify(a))).toEqual(a);
  });
});
