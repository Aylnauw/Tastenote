import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import type { BoardNode } from "../../src/board/types";
import { buildBoard, loadBoard, pushBoard, saveBoard } from "../../src/store/boards";
import { commitPending } from "../../src/store/history";
import { integrate } from "../../src/store/live";
import { parseBoard, type Raw } from "../../src/store/merge";
import { nodeFs } from "../../tests/nodeFs";
import { initRepo, openRepo, withRepoLock } from "./git.js";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
const memo = (id: string, text: string): BoardNode => ({ id, type: "memo", position: { x: 0, y: 0 }, width: 184, height: 184, data: { text, author: "me" } });
const pause = () => new Promise((r) => setTimeout(r, Math.random() * 4));

it("500 writes, half by the real server and half by the app's save: nothing lost", async () => {
  const root = await fs.mkdtemp(join(tmpdir(), "tastenote-stress-"));
  const disk = nodeFs(root);
  await saveBoard(disk, "S", [memo("shared", "0")], [], new Map());
  const path = join(root, "S", "board.json");
  const client = new Client({ name: "stress", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as unknown as { isError?: boolean; content: { text: string }[] };
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };

  const ids: string[] = [];
  const claude = (async () => {
    await call("get_board", { board: "S" });
    for (let i = 0; i < 250; i++) {
      // Every fifth write moves the note whose words the user keeps changing.
      if (i % 5 === 4) expect((await call("update_items", { board: "S", items: [{ id: "shared", x: -i, y: -1 }] })).kept).toEqual([]);
      else ids.push((await call("add_items", { board: "S", items: [{ type: "note", text: `c${i}`, x: i * 200, y: 1000 }] })).items[0].id);
      await pause();
    }
  })();

  const b = await loadBoard(disk, "S");
  let state = { nodes: b.nodes, edges: b.edges };
  let { base, known } = b;
  let mixed = 0;
  for (let i = 0; i < 250; i++) {
    const nodes = [...state.nodes.map((n) => (n.id === "shared" ? ({ ...n, data: { ...n.data, text: String(i + 1) } } as BoardNode) : n)), memo(`memo-a${i}`, `a${i}`)];
    const r = await pushBoard(disk, "S", nodes, state.edges, known, base);
    state = integrate({ nodes, edges: state.edges }, r.pushed, r.disk, (f) => buildBoard(disk, "S", f, b.scan));
    if (state.nodes.length > nodes.length) mixed++;
    ({ known } = r);
    base = r.disk;
    expect(parseBoard(await fs.readFile(path, "utf8"))).not.toBeNull();
    await pause();
  }
  await claude;
  await client.close();

  const nodes = parseBoard(await fs.readFile(path, "utf8"))!.nodes as (Raw & { data: Raw })[];
  const have = new Set(nodes.map((n) => n.id));
  const lost = [...ids, ...Array.from({ length: 250 }, (_, i) => `memo-a${i}`)].filter((id) => !have.has(id));
  console.log(`STRESS 500 writes, ${lost.length} lost, ${mixed} app saves met the server, ${nodes.length} items`);
  expect(lost).toEqual([]);
  expect(nodes).toHaveLength(451);
  expect(nodes.find((n) => n.id === "shared")).toMatchObject({ position: { x: -249, y: -1 }, data: { text: "250" } });
  expect(mixed).toBeGreaterThan(10);
  expect((await fs.readdir(join(root, "S"))).sort()).toEqual([".changes", "board.json"]);
  expect(await fs.readdir(join(root, "S", ".changes"))).toHaveLength(100);
  await fs.rm(root, { recursive: true });
}, 60_000);

it("200 writes with history, from two servers and the app at once: nothing lost, no lock left, the repo sound", async () => {
  const root = await fs.mkdtemp(join(tmpdir(), "tastenote-stress-history-"));
  const disk = nodeFs(root);
  await saveBoard(disk, "S", [], [], new Map());
  await commitPending(await initRepo(root));
  const server = async (name: string) => {
    const client = new Client({ name, version: "0.0.0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
    for (let i = 0; i < 50; i++) {
      const r = (await client.callTool({ name: "add_items", arguments: { board: "S", items: [{ type: "note", text: `${name}-${i}`, x: i * 200, y: name === "one" ? 1000 : 2000 }] } })) as unknown as { isError?: boolean; content: { text: string }[] };
      if (r.isError) throw new Error(r.content[0].text);
    }
    await client.close();
  };
  const app = (async () => {
    const repo = (await openRepo(root))!;
    const b = await loadBoard(disk, "S");
    let state = { nodes: b.nodes, edges: b.edges };
    let { base, known } = b;
    for (let i = 0; i < 100; i++) {
      const nodes = [...state.nodes, memo(`memo-a${i}`, `app-${i}`)];
      const r = await pushBoard(disk, "S", nodes, state.edges, known, base);
      state = integrate({ nodes, edges: state.edges }, r.pushed, r.disk, (f) => buildBoard(disk, "S", f, b.scan));
      ({ known } = r);
      base = r.disk;
      if (i % 4 === 3) await withRepoLock(root, () => commitPending(repo));
      await pause();
    }
    await withRepoLock(root, () => commitPending(repo));
  })();
  await Promise.all([server("one"), server("two"), app]);

  const git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" }).trim();
  const nodes = parseBoard(await fs.readFile(join(root, "S", "board.json"), "utf8"))!.nodes;
  expect(nodes).toHaveLength(200);
  git("fsck", "--strict", "--no-progress");
  expect(git("status", "--porcelain")).toBe("");
  const left = await fs.readdir(root, { recursive: true });
  expect(left.filter((f) => /(\.lock(\.break)?|tastenote-index|\.tmp)$/.test(f))).toEqual([]);
  // Every commit of Claude's holds its own note and nothing of the app's.
  const claude = git("log", "--author=claude@tastenote.local", "--format=%H").split("\n");
  expect(claude).toHaveLength(100);
  const texts = (rev: string) => (parseBoard(git("show", `${rev}:S/board.json`))!.nodes as { data: { text: string } }[]).map((n) => n.data.text);
  for (const rev of claude) {
    const was = new Set(texts(`${rev}^`));
    const fresh = texts(rev).filter((t) => !was.has(t));
    expect(fresh).toEqual([expect.stringMatching(/^(one|two)-\d+$/)]);
  }
  console.log(`STRESS history: 200 writes, ${git("rev-list", "--count", "HEAD")} commits`);
  await fs.rm(root, { recursive: true });
}, 240_000);
