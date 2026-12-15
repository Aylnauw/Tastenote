import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
const FFMPEG = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((p) => existsSync(p));

// The real helper on made-up pictures.
describe.skipIf(!FFMPEG)("finding by look through the server", () => {
  let root: string;
  let client: Client;
  type Res = { isError?: boolean; content: { type: string; text?: string }[] };
  const call = async (args: Record<string, unknown>) => (await client.callTool({ name: "find_by_look", arguments: args })) as unknown as Res;
  const ok = async (args: Record<string, unknown>) => {
    const r = await call(args);
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text!) as { results: { board: string; file: string; share?: number; distance?: number }[]; searched: number };
  };
  const make = (to: string, source: string, filter?: string) => execFileSync(FFMPEG!, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", source, ...(filter ? ["-vf", filter] : []), "-frames:v", "1", join(root, to)]);
  const boardJson = async (board: string, files: string[]) => fs.writeFile(join(root, board, "board.json"), JSON.stringify({ version: 1, nodes: files.map((file, i) => ({ id: `n${i}`, type: "media", file, position: { x: i * 300, y: 0 }, tw: 200, ar: 0.75 })), edges: [] }));

  beforeAll(async () => {
    root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-look-")));
    await fs.mkdir(join(root, "A"));
    await fs.mkdir(join(root, "B"));
    make("A/bars.png", "testsrc2=s=640x480");
    make("A/blue.png", "color=c=0x2255cc:s=320x240");
    make("B/red.jpg", "color=c=0xcc3322:s=320x240");
    make("B/bars small.jpg", "testsrc2=s=640x480", "scale=200:150");
    make("B/fractal.png", "mandelbrot=s=320x240");
    await fs.writeFile(join(root, "B", "broken.png"), "not a picture");
    await boardJson("A", ["bars.png", "blue.png"]);
    await boardJson("B", ["red.jpg", "bars small.jpg", "fractal.png", "broken.png"]);
    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
  }, 60_000);
  afterAll(async () => {
    await client?.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("puts a resized copy closest, across boards, and writes only the cache", async () => {
    const before = await Promise.all(["A/board.json", "B/board.json", "A/bars.png"].map((f) => fs.stat(join(root, f)).then((s) => s.mtimeMs)));
    const got = await ok({ like: { board: "A", file: "bars.png" } });
    expect(got.searched).toBe(5);
    expect([got.results[0].board, got.results[0].file]).toEqual(["B", "bars small.jpg"]);
    expect(got.results.map((r) => r.file)).not.toContain("bars.png");
    expect(await Promise.all(["A/board.json", "B/board.json", "A/bars.png"].map((f) => fs.stat(join(root, f)).then((s) => s.mtimeMs)))).toEqual(before);
    expect((await fs.readdir(join(root, "A"))).sort()).toEqual([".thumbs", "bars.png", "blue.png", "board.json"]);
  }, 60_000);

  it("tags every print with the Vision revision, and a broken picture leaves the rest", async () => {
    await ok({ color: "blue" });
    for (const board of ["A", "B"]) {
      const items = Object.values(JSON.parse(await fs.readFile(join(root, board, ".thumbs", "looks.json"), "utf8")).items) as { rev?: unknown }[];
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((i) => typeof i.rev === "number")).toBe(true);
    }
    // broken.png is on board B and cannot be read: B still gave its other four.
    expect((await ok({ color: "red", board: "B" })).searched).toBe(3);
  });

  it("finds each solid color first by its own name, and within one board", async () => {
    expect((await ok({ color: "blue" })).results[0].file).toBe("blue.png");
    expect((await ok({ color: "빨강" })).results[0].file).toBe("red.jpg");
    expect((await ok({ color: "#2255cc", board: "A" })).results[0]).toMatchObject({ file: "blue.png", share: 1 });
    expect((await ok({ color: "red", board: "A" })).results.map((r) => r.file)).not.toContain("red.jpg");
  });

  it("says why it cannot", async () => {
    for (const [args, words] of [
      [{}, "either color or like"],
      [{ color: "sky" }, "not a color"],
      [{ like: { board: "B", file: "broken.png" } }, "no picture to look from"],
      [{ color: "blue", board: "Z" }, "no board"],
    ] as const) {
      const r = await call(args);
      expect([r.isError, r.content[0].text]).toEqual([true, expect.stringContaining(words)]);
    }
  });
});
