import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadBoard } from "../../src/store/boards";
import { viewOf } from "../../src/store/live";
import { nodeFs } from "../../tests/nodeFs";
import { makeRoot } from "./fixtures.js";
import { jpegOrientation } from "./files.js";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

let root: string;
let away: string;
let client: Client;
type Res = { isError?: boolean; content: { type: string; text?: string }[] };
const connect = async () => {
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
};
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as unknown as Res;
/** The answer; a refusal is a test failure. */
async function ok(name: string, args: Record<string, unknown> = {}) {
  const r = await call(name, args);
  if (r.isError) throw new Error(r.content[0].text);
  return JSON.parse(r.content[0].text!);
}
const at = (...p: string[]) => join(root, ...p);
const text = (b = "A") => fs.readFile(at(b, "board.json"), "utf8");
type Item = { id: string; type?: string; position?: { x: number; y: number }; parentId?: string; width?: number; data?: Record<string, unknown>; claude?: { made?: true; change: string }; file?: string };
const nodes = async (b = "A"): Promise<Item[]> => JSON.parse(await text(b)).nodes;
const node = async (id: string, b = "A") => (await nodes(b)).find((n) => n.id === id)!;
/** The user edits board.json (as the app would save it). */
async function user(edit: (b: { nodes: Item[]; edges: Record<string, unknown>[] }) => void, b = "A") {
  const j = JSON.parse(await text(b));
  edit(j);
  await fs.writeFile(at(b, "board.json"), `${JSON.stringify(j, null, 2)}\n`);
}
/** Every file below `dir` with its bytes and time. */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await fs.readdir(dir, { withFileTypes: true, recursive: true })) {
    const p = join(e.parentPath, e.name);
    out[p] = e.isFile() ? `${(await fs.stat(p)).mtimeMs} ${await fs.readFile(p, "hex")}` : "dir";
  }
  return out;
}
/** The call is refused and not a byte below the root changes. */
async function refused(name: string, args: Record<string, unknown>, why?: RegExp) {
  const before = await snapshot(root);
  const r = await call(name, args);
  expect(r.isError, `${name} ${JSON.stringify(args).slice(0, 120)}: ${r.content[0].text}`).toBe(true);
  if (why) expect(r.content[0].text).toMatch(why);
  expect(await snapshot(root)).toEqual(before);
}

beforeEach(async () => {
  root = await makeRoot();
  away = await fs.mkdtemp(join(tmpdir(), "tastenote-away-"));
  // The fixture as the app saves it.
  await fs.writeFile(at("A", "board.json"), `${JSON.stringify(viewOf(JSON.parse(await text())), null, 2)}\n`);
  await connect();
});
afterEach(async () => {
  await client.close();
  await fs.rm(root, { recursive: true, force: true });
  await fs.rm(away, { recursive: true, force: true });
});

describe("get_board", () => {
  it("gives ids, absolute places, frames, arrows and other items", async () => {
    await user((b) => {
      b.nodes.find((n) => n.id === "frame-1")!.position = { x: 100, y: 50 };
      Object.assign(b.nodes.find((n) => n.id === "frame-1")!, { width: 400, height: 300 });
      b.nodes.find((n) => n.id === "media-1")!.position = { x: 10, y: 20 };
      b.nodes.push({ id: "comment-1", type: "comment", position: { x: 5, y: 5 }, parentId: "media-1", data: { author: "me", text: "hm" } });
    });
    const b = await ok("get_board", { board: "A" });
    expect(b.cards.find((c: Item) => c.file === "sunset.png")).toMatchObject({ id: "media-1", x: 110, y: 70, w: 200, h: 200, frame: "Warm", frameId: "frame-1" });
    expect(b.memos[0]).toMatchObject({ id: "memo-1", text: "keep grain", w: 184 });
    expect(b.frameItems).toEqual([{ title: "Warm", id: "frame-1", x: 100, y: 50, w: 400, h: 300 }]);
    expect(b.arrows).toEqual([{ id: "e1", from: "media-1", to: "media-2" }]);
    expect(b.others).toEqual([{ type: "comment", id: "comment-1", x: 115, y: 75, w: 28, h: 28, frameId: "media-1" }]);
    expect(JSON.stringify(b)).not.toContain("claude");
  });
});

describe("create_board", () => {
  it("makes an empty board the app opens, and it can be added to at once", async () => {
    expect(await ok("create_board", { name: "무드 보드" })).toEqual({ board: "무드 보드" });
    expect(await fs.readdir(at("무드 보드"))).toEqual(["board.json"]);
    expect(await text("무드 보드")).toBe('{\n  "version": 1,\n  "nodes": [],\n  "edges": []\n}\n');
    expect(await ok("add_items", { board: "무드 보드", items: [{ type: "note", text: "x" }] })).toMatchObject({ items: [{ x: 0, y: 0 }] });
  });

  it("refuses bad and taken names", async () => {
    await fs.mkdir(at("Café"));
    for (const name of ["", " ", "../x", "/abs", "a/b", "a\\b", "a:b", ".hidden", "..", "x".repeat(101), "a", "A", "café", "CAFÉ", "notes.txt", " x", "a\nb"]) await refused("create_board", { name });
    await refused("create_board", { name: "ok", path: "/tmp" });
  });
});

describe("add_items", () => {
  it("adds one of each, marked, and the app loads them", async () => {
    await fs.writeFile(join(away, "pic.png"), PNG);
    const before = await text();
    const r = await ok("add_items", {
      board: "A",
      items: [
        { type: "frame", title: "Ideas", ref: "f" },
        { type: "note", text: "one", color: "yellow", frame: "f", ref: "n1" },
        { type: "note", text: "two", frame: "f", ref: "n2" },
        { type: "text", text: "Heading", size: "large", beside: "f", side: "above" },
        { type: "shape", text: "box", color: "red", line: "thick", x: 5000, y: -300 },
        { type: "link", url: "https://example.com/a/b" },
        { type: "file", path: join(away, "pic.png"), source: "https://example.com/pic" },
        { type: "arrow", from: "n1", to: "n2" },
        { type: "arrow", from: "n2", to: "media-1" },
      ],
    });
    expect(r.change).toMatch(/^\d{8}-\d{6}-[0-9a-f]{6}$/);
    expect(r.items).toHaveLength(9);
    expect(r.items[4]).toMatchObject({ x: 5000, y: -300 });
    const app = await loadBoard(nodeFs(root), "A");
    const byId = new Map(app.nodes.map((n) => [n.id, n]));
    for (const it of r.items.slice(0, 7)) expect(byId.get(it.id)?.data.claude, it.type).toMatchObject({ made: true, change: r.change });
    expect(byId.get(r.items[1].id)).toMatchObject({ type: "memo", parentId: r.items[0].id, data: { text: "one", author: "Claude", color: "yellow" } });
    expect(byId.get(r.items[6].id)).toMatchObject({ type: "media", data: { file: "pic.png", kind: "Image", ar: 1, source: "https://example.com/pic", verdict: null } });
    expect(byId.get(r.items[5].id)).toMatchObject({ data: { kind: "Link", file: "example.com-a-b.md", source: "https://example.com/a/b" } });
    expect(app.edges.filter((e) => e.data?.claude)).toHaveLength(2);
    expect(app.inbox.map((i) => i.file)).toEqual(["evil.png"]); // the fixture's own trap
    // The two notes lie in the frame and apart from each other.
    const [f, a, b] = r.items;
    for (const n of [a, b]) expect(n.x >= f.x && n.y >= f.y && n.x + n.w <= f.x + f.w && n.y + n.h <= f.y + f.h).toBe(true);
    expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    // What was there is untouched, and board.json is just as the app writes it.
    const [was, is] = [JSON.parse(before), JSON.parse(await text())];
    for (const n of was.nodes) expect(is.nodes).toContainEqual(n);
    expect(await text()).toBe(`${JSON.stringify(viewOf(is), null, 2)}\n`);
    // Only its own files are new.
    expect((await fs.readdir(at("A"))).filter((n) => n.startsWith(".")).sort()).toEqual([".changes", ".thumbs"]);
    expect(await fs.readFile(join(away, "pic.png"))).toEqual(PNG);
  });

  it("keeps items and keys of board.json it does not know", async () => {
    await user((b) => { (b as Record<string, unknown>).later = 1; b.nodes.push({ id: "z", type: "hologram", x: 1 } as never); });
    await ok("add_items", { board: "A", items: [{ type: "note", text: "n" }] });
    const j = JSON.parse(await text());
    expect(j.later).toBe(1);
    expect(j.nodes).toContainEqual({ id: "z", type: "hologram", x: 1 });
  });

  it("never covers anything when it picks the place", async () => {
    const r = await ok("add_items", { board: "A", items: Array.from({ length: 30 }, (_, i) => ({ type: "note", text: "word ".repeat(i * 6 + 1), ...(i % 3 ? {} : { beside: "media-1", side: i % 2 ? "left" : "below" }) })) });
    const all = (await ok("get_board", { board: "A" }));
    const rects = [...r.items, ...all.cards.slice(0, 1)];
    for (const a of rects) for (const b of rects) {
      if (a.id === b.id) continue;
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} ${b.id}`).toBe(true);
    }
  });

  it("leaves room for an arrow between an item and the one it is put beside", async () => {
    const r = await ok("add_items", { board: "A", items: [{ type: "note", text: "a", ref: "a", x: 5000, y: 0 }, { type: "note", text: "b", ref: "b", beside: "a" }, { type: "note", text: "c", beside: "a", side: "below" }, { type: "arrow", from: "a", to: "b" }] });
    expect(r.items.map((n: Item & { x: number; y: number }) => [n.x, n.y]).slice(1, 3)).toEqual([[5280, 0], [5000, 208]]);
  });

  it("names a copied file like the Finder does and writes its md", async () => {
    await fs.writeFile(join(away, "sunset.png"), PNG);
    const r = await ok("add_items", { board: "A", items: [0, 1].map(() => ({ type: "file", path: join(away, "sunset.png") })) });
    expect(r.items.map((x: Item) => x.file)).toEqual(["sunset 2.png", "sunset 3.png"]);
    expect(await fs.readFile(at("A", "sunset.png"), "utf8")).toBe("bytes");
    expect(await fs.readFile(at("A", "sunset 2.png.md"), "utf8")).toMatch(/^---\nkind: "Image"\nadded: "\d{4}-\d\d-\d\d"\n---\n/);
    const l = await ok("add_items", { board: "A", items: [0, 1].map(() => ({ type: "link", url: "https://a.test/x" })) });
    expect(l.items.map((x: Item) => x.file)).toEqual(["a.test-x.md", "a.test-x-2.md"]);
  });

  it("refuses a whole call when one item is wrong", async () => {
    const good = { type: "note", text: "fine" };
    await fs.writeFile(join(away, "a.txt"), "x");
    await fs.mkdir(join(away, "dir.png"));
    await fs.symlink("/etc/hosts", join(away, "link.png"));
    const big = await fs.open(join(away, "big.mp4"), "w");
    await big.truncate(2 * 1024 ** 3 + 1);
    await big.close();
    await fs.writeFile(join(away, "ok.png"), PNG);
    const bad: [object, RegExp?][] = [
      [{ type: "comment", text: "hi" }],
      [{ type: "note", text: "hi", verdict: "like" }],
      [{ type: "note", text: "hi", reason: "because" }],
      [{ type: "note", text: "" }],
      [{ type: "note", text: "x".repeat(5001) }],
      [{ type: "note", text: "hi", color: "white" }],
      [{ type: "note", text: "hi", x: 1 }],
      [{ type: "note", text: "hi", x: 1, y: 2, beside: "media-1" }],
      [{ type: "note", text: "hi", x: 1e9, y: 0 }],
      [{ type: "note", text: "hi", beside: "nope" }, /items\[1\].*not on this board/],
      [{ type: "note", text: "hi", frame: "media-1" }, /not a frame/],
      [{ type: "note", text: "hi", ref: "media-1" }, /already taken/],
      [{ type: "arrow", from: "media-1", to: "media-1" }],
      [{ type: "arrow", from: "media-1", to: "media-2" }, /already joined/],
      [{ type: "link", url: "javascript:alert(1)" }],
      [{ type: "link", url: "file:///etc/hosts" }],
      [{ type: "file", path: "ok.png" }, /absolute/],
      [{ type: "file", path: join(away, "a.txt") }, /takes video/],
      [{ type: "file", path: join(away, "none.png") }, /no file/],
      [{ type: "file", path: join(away, "dir.png") }, /not a file/],
      [{ type: "file", path: join(away, "link.png") }, /takes video/],
      [{ type: "file", path: join(away, "big.mp4") }, /2 GB/],
    ];
    for (const [item, why] of bad) await refused("add_items", { board: "A", items: [good, item, { type: "file", path: join(away, "ok.png") }] }, why);
    await refused("add_items", { board: "A", items: Array.from({ length: 201 }, () => good) });
    await refused("add_items", { board: "A", items: [] });
    for (const board of ["../A", "/etc", "Nope", ".hidden", "notes.txt", "A/../A"]) await refused("add_items", { board, items: [good] });
    await refused("add_items", { board: "B", items: [good] }, /broken/);
  });

  it("does not write through symlinks", async () => {
    await fs.mkdir(join(away, "ch"));
    await fs.symlink(join(away, "ch"), at("A", ".changes"));
    await refused("add_items", { board: "A", items: [{ type: "note", text: "n" }] }, /symlink/);
    await fs.rm(at("A", ".changes"));
    await fs.rename(at("A", "board.json"), join(away, "board.json"));
    await fs.symlink(join(away, "board.json"), at("A", "board.json"));
    await refused("add_items", { board: "A", items: [{ type: "note", text: "n" }] }, /symlink/);
    await fs.symlink(away, at("Out"));
    await refused("add_items", { board: "Out", items: [{ type: "note", text: "n" }] });
  });

  it("keeps the last 100 changes", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 102; i++) ids.push((await ok("add_items", { board: "A", items: [{ type: "note", text: `${i}`, x: i * 300, y: 9000 }] })).change);
    const left = (await fs.readdir(at("A", ".changes"))).map((n) => n.slice(0, -5));
    expect(left.sort()).toEqual(ids.slice(2).sort());
  }, 30_000);

  it("reads a photo's EXIF turn", () => {
    const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, tiff.length + 8]), Buffer.from("Exif\0\0", "latin1"), tiff]);
    expect(jpegOrientation(Buffer.concat([Buffer.from([0xff, 0xd8]), app1, Buffer.from([0xff, 0xda, 0, 0])]))).toBe(6);
    expect(jpegOrientation(PNG)).toBe(1);
    expect(jpegOrientation(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff]))).toBe(1);
  });
});

describe("update_items", () => {
  it("changes text, place, size, color and frame; the mark says changed, not made", async () => {
    await user((b) => Object.assign(b.nodes.find((n) => n.id === "frame-1")!, { width: 900, height: 900 }));
    await ok("get_board", { board: "A" });
    const r = await ok("update_items", { board: "A", items: [{ id: "memo-2", text: "new", x: 300, y: 310, w: 200, h: 210, color: "purple", frame: "frame-1" }, { id: "media-2", w: 320, x: 2000, y: 0 }, { id: "frame-1", title: "Cold" }] });
    expect(r).toMatchObject({ updated: ["memo-2", "media-2", "frame-1"], kept: [] });
    const m = await node("memo-2");
    expect(m).toMatchObject({ position: { x: 300, y: 310 }, width: 200, height: 210, parentId: "frame-1", data: { text: "new", author: "me", color: "purple" } });
    expect(m.claude).toEqual({ change: r.change, at: expect.any(String) });
    expect(await node("media-2")).toMatchObject({ tw: 320, file: "loop.mp4" });
    expect(await ok("update_items", { board: "A", items: [{ id: "memo-2", text: "new" }] })).toMatchObject({ change: null, updated: [] });
    expect(await fs.readdir(at("A", ".changes"))).toHaveLength(1);
    await ok("update_items", { board: "A", items: [{ id: "memo-2", frame: null }] });
    expect(await node("memo-2")).toMatchObject({ position: { x: 300, y: 310 } });
    expect((await node("memo-2")).parentId).toBeUndefined();
  });

  it("leaves the user's newer text, says so, and still changes the rest", async () => {
    await ok("get_board", { board: "A" });
    await user((b) => { b.nodes.find((n) => n.id === "memo-2")!.data!.text = "mine, newer"; });
    const r = await ok("update_items", { board: "A", items: [{ id: "memo-2", text: "Claude's", x: 900, y: 900 }] });
    expect(r.kept).toEqual([{ id: "memo-2", field: "text", now: "mine, newer" }]);
    expect(r.userChanged).toEqual({ added: [], changed: ["memo-2"], removed: [] });
    expect(await node("memo-2")).toMatchObject({ position: { x: 900, y: 900 }, data: { text: "mine, newer" } });
    // Claude has read it now, so it may change it on purpose, and its own words are not taken for the user's.
    for (const text of ["second", "third"]) expect(await ok("update_items", { board: "A", items: [{ id: "memo-2", text }] })).toMatchObject({ updated: ["memo-2"], kept: [] });
  });

  it("needs get_board first, and refuses what is the user's or not there", async () => {
    await refused("update_items", { board: "A", items: [{ id: "memo-2", text: "x" }] }, /get_board first/);
    await user((b) => { b.nodes.push({ id: "comment-1", type: "comment", position: { x: 5, y: 5 }, data: { author: "me", text: "hm" } }); });
    await ok("get_board", { board: "A" });
    await user((b) => { b.nodes.push({ id: "memo-9", type: "memo", position: { x: 5, y: 5 }, data: { author: "me", text: "later" } }); });
    const bad: [object, RegExp?][] = [
      [{ id: "comment-1", text: "x" }, /comment cannot be changed/],
      [{ id: "comment-1", x: 1, y: 1 }, /comment cannot be changed/],
      [{ id: "media-1", verdict: "like" }],
      [{ id: "media-1", reason: "x" }],
      [{ id: "media-1", text: "x" }, /text cannot be set on a card/],
      [{ id: "media-1", file: "other.png" }],
      [{ id: "media-1", h: 100 }],
      [{ id: "media-1" }],
      [{ id: "memo-2", color: "white" }],
      [{ id: "memo-2", title: "x" }],
      [{ id: "frame-1", frame: "frame-1" }, /into itself/],
      [{ id: "e1", x: 1 }, /arrow/],
      [{ id: "nope", x: 1 }, /not on this board/],
      [{ id: "memo-9", x: 1 }, /new since/],
    ];
    for (const [item, why] of bad) await refused("update_items", { board: "A", items: [{ id: "memo-1", text: "fine" }, item] }, why);
  });
});

describe("remove_items", () => {
  const add = async (items: object[]) => (await ok("add_items", { board: "A", items })).items.map((x: Item) => x.id) as string[];

  it("removes Claude's items and the arrows on them; the file stays", async () => {
    await fs.writeFile(join(away, "pic.png"), PNG);
    const start = await text();
    const ids = await add([{ type: "file", path: join(away, "pic.png"), ref: "p" }, { type: "note", text: "n", ref: "n" }, { type: "arrow", from: "p", to: "n" }]);
    const r = await ok("remove_items", { board: "A", ids: ids.slice(0, 2) });
    expect(new Set(r.removed)).toEqual(new Set(ids));
    expect(await text()).toBe(start);
    expect(await fs.readFile(at("A", "pic.png"))).toEqual(PNG);
  });

  it("keeps the user's item where it is when its frame goes", async () => {
    const [frame] = await add([{ type: "frame", title: "F", x: 4000, y: 100, w: 500, h: 500 }]);
    await user((b) => { b.nodes.push({ id: "memo-9", type: "memo", position: { x: 10, y: 20 }, parentId: frame, data: { author: "me", text: "mine" } }); });
    await ok("remove_items", { board: "A", ids: [frame] });
    expect(await node("memo-9")).toEqual({ id: "memo-9", type: "memo", position: { x: 4010, y: 120 }, data: { author: "me", text: "mine" } });
  });

  it("refuses the user's items and ones the user built on", async () => {
    const [a, b, c, d] = await add([1, 2, 3, 4].map((n) => ({ type: "note", text: `${n}` })));
    await user((x) => {
      x.nodes.find((n) => n.id === a)!.data!.text = "mine now";
      x.edges.push({ id: "e9", source: b, target: "media-1", sourceHandle: null, targetHandle: null });
      x.nodes.push({ id: "comment-1", type: "comment", position: { x: 1, y: 1 }, parentId: c, data: { author: "me", text: "why?" } });
    });
    await refused("remove_items", { board: "A", ids: [d, a] }, /has written in/);
    await refused("remove_items", { board: "A", ids: [d, b] }, /arrow or comment/);
    await refused("remove_items", { board: "A", ids: [d, c] }, /arrow or comment/);
    for (const id of ["memo-1", "media-1", "frame-1", "e1", "comment-1"]) await refused("remove_items", { board: "A", ids: [d, id] }, /the user's/);
    await refused("remove_items", { board: "A", ids: [d, "nope"] }, /not on this board/);
    await ok("get_board", { board: "A" });
    await ok("update_items", { board: "A", items: [{ id: "memo-1", text: "reworded" }] });
    await refused("remove_items", { board: "A", ids: ["memo-1"] }, /the user's/);
  });
});

describe("a card the user pinned is the user's", () => {
  it("is kept by remove_items and by undo_change, pins block and all", async () => {
    for (const pins of ['pins:\n  - {"id":"p-a","kind":"steal","text":"this"}\n', "pins:\n  - hand written\n"]) {
      const r = await ok("add_items", { board: "A", items: [{ type: "link", url: "https://example.com/pinned" }] });
      const id = r.items[0].id as string;
      const file = (await node(id)).file!;
      const md = (await fs.readFile(at("A", file), "utf8")).replace("---\n", `---\n${pins}`);
      await fs.writeFile(at("A", file), md);
      await refused("remove_items", { board: "A", ids: [id] }, /has given .* a pin/);
      expect(await ok("undo_change", { change: r.change })).toMatchObject({ kept: [{ id, why: "edited" }] });
      expect(await node(id)).toBeDefined();
      expect(await fs.readFile(at("A", file), "utf8")).toBe(md);
    }
  });
});

describe("undo_change", () => {
  it("restores board.json byte for byte after a server restart, for each kind of change", async () => {
    const texts = [await text()];
    const changes: string[] = [];
    const step = async (name: string, args: object) => { const r = await ok(name, { board: "A", ...args }); changes.push(r.change); texts.push(await text()); return r; };
    const add = await step("add_items", { items: [{ type: "frame", title: "F", ref: "f" }, { type: "note", text: "a", frame: "f", ref: "a" }, { type: "arrow", from: "a", to: "media-1" }] });
    await ok("get_board", { board: "A" });
    await step("update_items", { items: [{ id: "memo-1", text: "reworded", color: "yellow" }, { id: "media-1", x: 700, y: 700, frame: null }, { id: add.items[1].id, text: "b" }] });
    await step("remove_items", { ids: [add.items[0].id, add.items[2].id] });
    await client.close();
    await connect();
    for (let i = changes.length - 1; i >= 0; i--) {
      expect(await ok("undo_change", { change: changes[i] })).toEqual({ change: changes[i], board: "A", undone: true, kept: [] });
      expect(await text(), `change ${i}`).toBe(texts[i]);
    }
    expect(await ok("undo_change", { change: changes[0] })).toMatchObject({ undone: false });
  });

  it("keeps what the user changed since, and refuses bad ids", async () => {
    const r = await ok("add_items", { board: "A", items: [{ type: "note", text: "a" }, { type: "note", text: "b" }] });
    await user((b) => { b.nodes.find((n) => n.id === r.items[0].id)!.data!.text = "mine"; });
    expect(await ok("undo_change", { change: r.change })).toMatchObject({ undone: true, kept: [{ id: r.items[0].id, why: "edited" }] });
    expect((await node(r.items[0].id)).data!.text).toBe("mine");
    expect(await node(r.items[1].id)).toBeUndefined();
    for (const change of ["../../A/board", "", "20261213-100000-zzzzzz", "20261213-100000-aaaaaa"]) await refused("undo_change", { change });
  });
});

describe("what the user judged", () => {
  it.each(["verdict: like", "reason: user wrote this", "body"])("a card of Claude's with %s is neither removed nor undone", async (what) => {
    const pic = join(away, "pic.png");
    await fs.writeFile(pic, PNG);
    const { items, change } = await ok("add_items", { board: "A", items: [{ type: "file", path: pic }, { type: "link", url: "https://example.com/x" }] });
    for (const f of (await nodes()).filter((n) => items.some((i: Item) => i.id === n.id)).map((n) => n.file!)) {
      const md = at("A", f.endsWith(".md") ? f : `${f}.md`);
      const was = await fs.readFile(md, "utf8");
      await fs.writeFile(md, what === "body" ? `${was}\nmy own note\n` : was.replace("---\n", `---\n${what}\n`));
    }
    for (const i of items) await refused("remove_items", { board: "A", ids: [i.id] }, /the user/);
    const u = await ok("undo_change", { change });
    expect(u).toMatchObject({ undone: false });
    expect(u.kept.map((k: { id: string }) => k.id).sort()).toEqual(items.map((i: Item) => i.id).sort());
  });

  it("an old half copy is cleared away by the next change, a fresh one is not", async () => {
    const [old, fresh] = [Date.now() - 2 * 3600_000, Date.now()].map((t) => `.claude-${t}-abcdef.tmp`);
    for (const n of [old, fresh]) await fs.writeFile(at("A", n), "x");
    await ok("add_items", { board: "A", items: [{ type: "note", text: "hi" }] });
    const left = await fs.readdir(at("A"));
    expect(left).not.toContain(old);
    expect(left).toContain(fresh);
  });
});
