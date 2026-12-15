import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commitPending } from "../../src/store/history";
import { initRepo } from "./git.js";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
let root: string;
let client: Client;

async function board(name: string, n: number) {
  const dir = join(root, name);
  await fs.mkdir(dir);
  const nodes: unknown[] = [{ id: "f1", type: "frame", position: { x: 0, y: 0 }, data: { title: "Frame" } }];
  for (let i = 0; i < n; i++) {
    const file = `ref-${i}.png`;
    nodes.push({ id: `m${i}`, type: "media", file, position: { x: 0, y: 0 }, tw: 200, ar: 1, parentId: i % 2 ? "f1" : undefined });
    await fs.writeFile(join(dir, file), "x");
    await fs.writeFile(
      join(dir, `${file}.md`),
      `---\nkind: "Image"\nverdict: "${i % 3 ? "like" : "dislike"}"\nsource: "https://example.com/some/long/source/path/${i}"\nadded: "2026-12-01"\nreason: |\n  A reason of ordinary length for card ${i}, about grain and light.\npins:\n  - {"id":"p-${i}-a","kind":"steal","text":"the grain and the soft light here","x":0.42,"y":0.31}\n  - {"id":"p-${i}-b","kind":"skip","text":"카메라 흔들림은 빼기","x":0.5,"y":0.5,"t":2.433333}\n  - {"id":"p-${i}-c","kind":"steal","text":"the overshoot on the type"}\n---\nA short note about this reference, number ${i}.\n`,
    );
  }
  const edges = Array.from({ length: n / 2 }, (_, i) => ({ id: `e${i}`, source: `m${i}`, target: `m${i + 1}`, sourceHandle: null, targetHandle: null }));
  await fs.writeFile(join(dir, "board.json"), JSON.stringify({ version: 1, nodes, edges }));
}

beforeAll(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "tastenote-perf-"));
  await board("Big", 200);
  await board("Big2", 200);
  for (let i = 0; i < 19; i++) await board(`Small${i}`, 5);
  client = new Client({ name: "perf", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
  await client.callTool({ name: "list_boards", arguments: {} }); // warm up
});
afterAll(async () => {
  await client.close();
  await fs.rm(root, { recursive: true, force: true });
});

async function median(name: string, args: Record<string, unknown>) {
  const times: number[] = [];
  let size = 0;
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
    times.push(performance.now() - t);
    expect((r as { isError?: boolean }).isError, r.content[0].text).toBeFalsy();
    size = Buffer.byteLength(r.content[0].text);
  }
  times.sort((a, b) => a - b);
  return { ms: times[2], size };
}

describe("performance", () => {
  it("get_board with 200 cards: median <= 300ms, text <= 200KB", async () => {
    const r = await median("get_board", { board: "Big" });
    console.log(`PERF get_board 200 cards: ${r.ms.toFixed(1)}ms, ${(r.size / 1024).toFixed(1)}KB`);
    expect(r.ms).toBeLessThanOrEqual(300);
    expect(r.size).toBeLessThanOrEqual(200 * 1024);
  });

  it("get_taste on 200 cards with 3 pins each: median < 300ms, text < 200KB", async () => {
    const r = await median("get_taste", { board: "Big" });
    console.log(`PERF get_taste 200 cards x 3 pins: ${r.ms.toFixed(1)}ms, ${(r.size / 1024).toFixed(1)}KB`);
    expect(r.ms).toBeLessThan(300);
    expect(r.size).toBeLessThan(200 * 1024);
  });

  it("add_items with 50 items on a 200-card board: median <= 500ms", async () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ type: "note", text: `A note of ordinary length about card ${i}, its grain and its light.`, ...(i % 5 ? {} : { beside: `m${i}` }) }));
    const r = await median("add_items", { board: "Big2", items });
    console.log(`PERF add_items 50 on 200 cards: ${r.ms.toFixed(1)}ms, ${(r.size / 1024).toFixed(1)}KB`);
    expect(r.ms).toBeLessThanOrEqual(500);
  });

  // Last of the writes: history stays on from here.
  it("history adds <= 300ms to a write on a 200-card board", async () => {
    const items = [{ type: "note", text: "one more" }];
    const before = await median("add_items", { board: "Big", items });
    await commitPending(await initRepo(root));
    await client.callTool({ name: "add_items", arguments: { board: "Big", items } });
    const after = await median("add_items", { board: "Big", items });
    console.log(`PERF add_items with history: ${after.ms.toFixed(1)}ms, without ${before.ms.toFixed(1)}ms, adds ${(after.ms - before.ms).toFixed(1)}ms`);
    expect(after.ms - before.ms).toBeLessThanOrEqual(300);
  }, 60_000);

  it("list_boards with 21 boards: median <= 300ms", async () => {
    const r = await median("list_boards", {});
    console.log(`PERF list_boards 21 boards: ${r.ms.toFixed(1)}ms`);
    expect(r.ms).toBeLessThanOrEqual(300);
  });
});
