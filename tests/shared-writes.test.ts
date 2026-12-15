import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { swapText } from "../mcp/src/lock";
import type { BoardNode } from "../src/board/types";
import { buildBoard, loadBoard, pushBoard, seedDemo } from "../src/store/boards";
import { integrate } from "../src/store/live";
import { parseBoard, type Raw } from "../src/store/merge";
import { nodeFs } from "./nodeFs";

// The app's save path and another writer (the MCP server) on one real folder.

const DEMO = "Motion refs, Dec";
let dir: string;
let root: string;
const json = () => join(root, DEMO, "board.json");
const read = async () => parseBoard(await readFile(json(), "utf8"))!;
const nodeOf = async (id: string) => ((await read()).nodes as Raw[]).find((n) => n.id === id) as Raw & { data: Raw; position: Raw };
/** Writes board.json as the server does: under the lock, from what is there now. */
async function outside(edit: (nodes: Raw[]) => Raw[]) {
  const text = await readFile(json(), "utf8");
  const b = parseBoard(text)!;
  expect((await swapText(json(), text, `${JSON.stringify({ ...b, nodes: edit(b.nodes as Raw[]) }, null, 2)}\n`)).ok).toBe(true);
}
const note = (id: string, text: string): Raw => ({ id, position: { x: 900, y: 900 }, width: 184, height: 184, type: "memo", data: { text, author: "Claude" } });
const setText = (nodes: BoardNode[], id: string, text: string) => nodes.map((n) => (n.id === id ? ({ ...n, data: { ...n.data, text } } as BoardNode) : n));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tastenote-shared-"));
  root = join(dir, "References");
  await seedDemo(nodeFs(root));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("the app and another writer on one board", () => {
  it("app and server change different items at once, both survive", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await outside((ns) => [...ns, note("memo-c1", "from Claude")]);
    const mine = setText(b.nodes, "memo", "from me");
    const r = await pushBoard(fs, DEMO, mine, b.edges, b.known, b.base);
    expect((await nodeOf("memo")).data.text).toBe("from me");
    expect((await nodeOf("memo-c1")).data.text).toBe("from Claude");
    // …and the open board shows it.
    const shown = integrate({ nodes: mine, edges: b.edges }, r.pushed, r.disk, (f) => buildBoard(fs, DEMO, f, b.scan));
    expect(shown.nodes.some((n) => n.id === "memo-c1")).toBe(true);
    expect(shown.nodes).toHaveLength(mine.length + 1);
  });

  it("both change one note, the app's text stays", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await outside((ns) => ns.map((n) => (n.id === "memo" ? { ...n, position: { x: 5, y: 5 }, data: { ...(n.data as Raw), text: "Claude's" } } : n)));
    await pushBoard(fs, DEMO, setText(b.nodes, "memo", "mine"), b.edges, b.known, b.base);
    expect(await nodeOf("memo")).toMatchObject({ data: { text: "mine" }, position: { x: 5, y: 5 } });
  });

  it("a save with nothing to say writes nothing", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await outside((ns) => [...ns, { ...note("memo-c1", "x"), future: true }]);
    const before = await stat(json());
    await pushBoard(fs, DEMO, b.nodes, b.edges, b.known, b.base);
    const after = await stat(json());
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
  });

  it("a deleted card stays deleted, what it does not know stays", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await outside((ns) => [...ns, { id: "z", type: "hologram", glow: 1 }]);
    await pushBoard(fs, DEMO, b.nodes.filter((n) => n.id !== "memo"), b.edges.filter((e) => e.source !== "memo" && e.target !== "memo"), b.known, b.base);
    expect(await nodeOf("memo")).toBeUndefined();
    expect(await nodeOf("z")).toEqual({ id: "z", type: "hologram", glow: 1 });
  });

  it("a board.json that broke on disk is backed up before the save", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await writeFile(json(), "{oops");
    await pushBoard(fs, DEMO, setText(b.nodes, "memo", "mine"), b.edges, b.known, b.base);
    const bak = (await readdir(join(root, DEMO))).filter((f) => f.endsWith(".bak"));
    expect(bak).toHaveLength(1);
    expect(await readFile(join(root, DEMO, bak[0]), "utf8")).toBe("{oops");
    expect((await nodeOf("memo")).data.text).toBe("mine");
  });

  it("a board folder that is gone is not made again", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await rm(join(root, DEMO), { recursive: true });
    const liked = b.nodes.map((n) => (n.type === "media" ? ({ ...n, data: { ...n.data, reason: "new" } } as BoardNode) : n));
    await expect(pushBoard(fs, DEMO, liked, b.edges, b.known, b.base)).rejects.toThrow("gone");
    expect(await readdir(root)).toEqual([]);
  });

  it("a folder without a board.json gets one", async () => {
    const fs = nodeFs(root);
    await mkdir(join(root, "Loose"));
    const b = await loadBoard(fs, "Loose");
    await pushBoard(fs, "Loose", [{ id: "memo-1", type: "memo", position: { x: 0, y: 0 }, data: { text: "hi", author: "me" } }], [], b.known, b.base);
    expect((await loadBoard(fs, "Loose")).nodes).toHaveLength(1);
  });
});
