import { mkdtemp, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stressNodes } from "../src/board/stress";
import type { BoardNode } from "../src/board/types";
import { loadBoard, saveBoard, seedDemo } from "../src/store/boards";
import { parseMd } from "../src/store/format";
import { nodeFs } from "./nodeFs";

const DEMO = "Motion refs, Dec";
let dir: string;
let root: string;
let board: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tastenote-boards-"));
  root = join(dir, "References");
  board = join(root, DEMO);
  await seedDemo(nodeFs(root));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const media = (nodes: BoardNode[], id: string) => {
  const n = nodes.find((x) => x.id === id);
  if (!n || n.type !== "media") throw new Error(`no media ${id}`);
  return n.data;
};

describe("external edits on a real folder", () => {
  it("reflects an md edit", async () => {
    const fs = nodeFs(root);
    const md = (await fs.readText(`${DEMO}/APC_0057.jpg.md`))!;
    expect(parseMd(md).front.reason).toBeUndefined();
    // Hand edit: an unquoted value added before the closing delimiter.
    await writeFile(join(board, "APC_0057.jpg.md"), md.replace(/\n---\n/, "\nreason: Edited by Claude\n---\n"));
    const b = await loadBoard(fs, DEMO);
    expect(media(b.nodes, "img").reason).toBe("Edited by Claude");
  });

  it("lists real file sizes and gives cards their original's size", async () => {
    const fs = nodeFs(root);
    await writeFile(join(board, "new.mov"), "12345");
    const entries = await fs.list(DEMO);
    expect(entries.find((e) => e.name === "new.mov")!.size).toBe(5);
    expect((await fs.list("")).find((e) => e.name === DEMO)!.size).toBe(0);
    const b = await loadBoard(fs, DEMO);
    const jpg = entries.find((e) => e.name === "APC_0057.jpg")!.size;
    expect(jpg).toBeGreaterThan(0);
    expect(media(b.nodes, "img").bytes).toBe(jpg);
  });

  it("marks a deleted original missing", async () => {
    const fs = nodeFs(root);
    const n = (await loadBoard(fs, DEMO)).nodes.length;
    await unlink(join(board, "Liquid.png"));
    const b = await loadBoard(fs, DEMO);
    expect(media(b.nodes, "psd").missing).toBe(true);
    expect(b.nodes).toHaveLength(n);
  });

  it("puts a new file in the inbox", async () => {
    const fs = nodeFs(root);
    const n = (await loadBoard(fs, DEMO)).nodes.length;
    await writeFile(join(board, "new.mov"), "x");
    const b = await loadBoard(fs, DEMO);
    expect(b.inbox.map((i) => i.file)).toContain("new.mov");
    expect(b.nodes).toHaveLength(n);
  });

  it("recovers from a broken board.json", async () => {
    const fs = nodeFs(root);
    await writeFile(join(board, "board.json"), "{oops");
    const b = await loadBoard(fs, DEMO);
    const names = await readdir(board);
    const baks = names.filter((f) => f.endsWith(".bak"));
    expect(baks).toHaveLength(1);
    expect(baks[0]).toMatch(/^board\.json\.\d{8}-\d{6}\.bak$/);
    // Originals: everything but board.json, backups, dot/temp files and "<original>.md".
    const originals = names.filter(
      (f) => f !== "board.json" && !f.endsWith(".bak") && !f.startsWith(".") && !(f.endsWith(".md") && names.includes(f.slice(0, -3))),
    );
    expect(b.nodes.filter((x) => x.type === "media")).toHaveLength(originals.length);
    expect(b.nodes).toHaveLength(originals.length);
    const saved = JSON.parse((await fs.readText(`${DEMO}/board.json`))!);
    expect(saved.version).toBe(1);
    expect(saved.nodes).toHaveLength(originals.length);
    // The md values were read into the rebuilt cards.
    expect(b.nodes.some((x) => x.type === "media" && x.data.file === "APC_0057.jpg" && x.data.pins?.[0].kind === "skip")).toBe(true);
  });

  it("keeps an outside md edit while the app saves", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    const outside = '---\nkind: "Image"\nverdict: "dislike"\nreason: "Changed outside"\ntags: [a, b]\n---\nClaude wrote this.\n';
    await writeFile(join(board, "APC_0057.jpg.md"), outside);
    const moved = b.nodes.map((n) => (n.id === "memo" ? { ...n, position: { x: 11, y: 22 } } : n));
    await saveBoard(fs, DEMO, moved, b.edges, b.known);
    expect(await fs.readText(`${DEMO}/APC_0057.jpg.md`)).toBe(outside);
    const saved = JSON.parse((await fs.readText(`${DEMO}/board.json`))!);
    expect(saved.nodes.find((n: { id: string }) => n.id === "memo").position).toEqual({ x: 11, y: 22 });
  });

  it("100-node board is fast", async () => {
    const fs = nodeFs(root);
    const name = "Stress";
    // Every media card gets its own original so load reads ~one md per card.
    const nodes = stressNodes(100).map((n): BoardNode => {
      if (n.type !== "media") return n;
      const file = n.data.kind === "Link" ? `${n.id} ${n.data.file}` : `${n.id}-${n.data.file}`;
      return { ...n, data: { ...n.data, file, mdText: undefined } };
    });
    expect(nodes).toHaveLength(100);
    for (const n of nodes) if (n.type === "media" && n.data.kind !== "Link") await fs.writeText(`${name}/${n.data.file}`, "x");
    let known = await saveBoard(fs, name, nodes, [], new Map());

    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const loads: number[] = [];
    const saves: number[] = [];
    const coldSaves: number[] = [];
    let loaded = await loadBoard(fs, name);
    for (let i = 0; i < 5; i++) {
      let t = performance.now();
      loaded = await loadBoard(fs, name);
      loads.push(performance.now() - t);

      const moved = loaded.nodes.map((n) => (n.id === "s0" ? { ...n, position: { x: i, y: i } } : n));
      t = performance.now();
      known = await saveBoard(fs, name, moved, loaded.edges, loaded.known);
      saves.push(performance.now() - t);

      // Worst case: every md rewritten (empty known).
      t = performance.now();
      await saveBoard(fs, name, moved, loaded.edges, new Map());
      coldSaves.push(performance.now() - t);
    }
    expect(loaded.nodes).toHaveLength(100);
    const m = { load: median(loads), save: median(saves), coldSave: median(coldSaves) };
    console.log(`100-node medians (ms): load ${m.load.toFixed(1)}, save ${m.save.toFixed(1)}, save all md ${m.coldSave.toFixed(1)}`);
    expect(m.load).toBeLessThanOrEqual(500);
    expect(m.save).toBeLessThanOrEqual(100);
    expect(m.coldSave).toBeLessThanOrEqual(100);
    expect(known.size).toBeGreaterThan(0);
  });
});
