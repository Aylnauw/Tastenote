import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { BoardNode } from "../src/board/types";
import { buildBoard, loadBoard, pushBoard, saveBoard } from "../src/store/boards";
import { toFiles } from "../src/store/format";
import { integrate } from "../src/store/live";
import { parseBoard, type Raw } from "../src/store/merge";
import { nodeFs } from "./nodeFs";

const memo = (id: string, text: string): BoardNode => ({ id, type: "memo", position: { x: 0, y: 0 }, width: 184, height: 184, data: { text, author: "Aylyn" } });

it("500 writes from two processes: nothing lost, board.json always valid", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tastenote-stress-"));
  const root = join(dir, "References");
  const fs = nodeFs(root);
  await saveBoard(fs, "S", [memo("shared", "0")], [], new Map());
  const path = join(root, "S", "board.json");

  let running = true;
  const other = new Promise<number | null>((done) => {
    spawn(process.execPath, [fileURLToPath(new URL("./stress-writer.mjs", import.meta.url)), join(root, "S")], { stdio: "inherit" }).on("exit", done);
  }).finally(() => (running = false));
  let reads = 0;
  const reader = (async () => {
    while (running) {
      expect(parseBoard(await readFile(path, "utf8"))).not.toBeNull();
      reads++;
      await new Promise((r) => setTimeout(r, 1));
    }
  })();

  // The app: each turn adds a note and rewrites the shared one's text, then saves and takes in the rest.
  const b = await loadBoard(fs, "S");
  let state = { nodes: b.nodes, edges: b.edges };
  let { base, known } = b;
  let mixed = 0;
  for (let i = 0; i < 250; i++) {
    const nodes = [...state.nodes.map((n) => (n.id === "shared" ? ({ ...n, data: { ...n.data, text: String(i + 1) } } as BoardNode) : n)), memo(`memo-a${i}`, `a${i}`)];
    const r = await pushBoard(fs, "S", nodes, state.edges, known, base);
    state = integrate({ nodes, edges: state.edges }, r.pushed, r.disk, (f) => buildBoard(fs, "S", f, b.scan));
    if (state.nodes.length > nodes.length) mixed++;
    ({ known } = r);
    base = r.disk;
    await new Promise((done) => setTimeout(done, Math.random() * 4));
  }
  expect(await other).toBe(0);
  await reader;

  const nodes = parseBoard(await readFile(path, "utf8"))!.nodes as (Raw & { data: Raw })[];
  const texts = new Map(nodes.map((n) => [n.id, n.data.text]));
  const lost = [...Array(250).keys()].flatMap((i) => [`a${i}`, `c${i}`]).filter((t) => texts.get(`memo-${t}`) !== t);
  console.log(`500 writes, ${lost.length} lost, ${reads} valid reads, ${mixed} app saves met the other writer, ${nodes.length} items`);
  expect(lost).toEqual([]);
  expect(nodes).toHaveLength(501);
  expect(nodes.find((n) => n.id === "shared")).toMatchObject({ position: { x: 250, y: 0 }, data: { text: "250" } });
  expect(mixed).toBeGreaterThan(10);
  expect(await readdir(join(root, "S"))).toEqual(["board.json"]);
  // The open board ends up as the file, once it has read the last write.
  const last = await pushBoard(fs, "S", state.nodes, state.edges, known, base);
  const shown = integrate(state, last.pushed, last.disk, (f) => buildBoard(fs, "S", f, b.scan));
  expect(toFiles(shown.nodes, shown.edges).board.nodes).toHaveLength(501);
  await rm(dir, { recursive: true });
}, 60_000);
