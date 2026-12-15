import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initRepo } from "./git.js";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
const FFMPEG = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((p) => existsSync(p));

describe.skipIf(!FFMPEG)("saving a frame through the server", () => {
  let media: string;
  let root: string;
  let client: Client;
  type Res = { isError?: boolean; content: { type: string; text?: string }[] };
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as unknown as Res;
  async function ok(name: string, args: Record<string, unknown>) {
    const r = await call(name, args);
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text!);
  }
  const at = (...p: string[]) => join(root, ...p);
  const board = async () => JSON.parse(await fs.readFile(at("A", "board.json"), "utf8")) as { nodes: Record<string, any>[]; edges: Record<string, any>[] };
  const card = (id: string, file: string) => ({ id, type: "media", file, position: { x: 0, y: 0 }, tw: 280, ar: 0.75 });
  const size = (path: string) => execFileSync("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", path], { encoding: "utf8" }).match(/\d+$/gm)!.map(Number);

  beforeAll(async () => {
    media = await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-still-clips-"));
    const make = (args: string[], name: string) => execFileSync(FFMPEG!, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x480:r=30:d=2", ...args, join(media, name)]);
    make(["-c:v", "libx264", "-pix_fmt", "yuv420p"], "clip.mp4");
    make(["-c:v", "libvpx-vp9"], "web.webm");
  }, 60_000);
  beforeEach(async () => {
    await client?.close();
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-still-root-")));
    await fs.mkdir(at("A"));
    for (const f of ["clip.mp4", "web.webm"]) await fs.copyFile(join(media, f), at("A", f));
    await fs.writeFile(at("A", "clip.mp4.md"), '---\nkind: "Video"\nsource: "https://made-up.example/v"\n---\n');
    await fs.writeFile(at("A", "pic.png"), "x");
    await fs.writeFile(at("A", "board.json"), JSON.stringify({ version: 1, nodes: [card("v1", "clip.mp4"), { ...card("v2", "web.webm"), position: { x: 0, y: 600 } }, card("p1", "pic.png")], edges: [] }));
    await initRepo(root);
    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
  });
  afterAll(async () => {
    await client?.close();
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(media, { recursive: true, force: true });
  });

  it("makes a marked full-size card beside the video with an arrow, and undo takes both off the board", async () => {
    const before = await fs.stat(at("A", "clip.mp4"));
    const got = await ok("save_frame", { board: "A", file: "clip.mp4", time: 0.5 });
    const name = "clip at 0m00.50s.png";
    expect(size(at("A", name))).toEqual([640, 480]);
    const md = await fs.readFile(at("A", `${name}.md`), "utf8");
    expect(md).toContain('source: "https://made-up.example/v"');
    expect(md).toContain('frame_of: "clip.mp4"\nframe_time: 0.5\n');
    const b = await board();
    const made = b.nodes.find((n) => n.file === name)!;
    expect(made.claude).toMatchObject({ made: true, change: got.change });
    expect(made.position.x).toBeGreaterThan(280);
    expect(b.edges).toMatchObject([{ source: "v1", target: made.id }]);
    expect((await fs.stat(at("A", "clip.mp4"))).mtimeMs).toBe(before.mtimeMs);
    expect((await ok("undo_change", { change: got.change })).undone).toBe(true);
    const after = await board();
    expect([after.nodes.length, after.edges.length]).toEqual([3, 0]);
  }, 30_000);

  it("reads a WebM with ffmpeg and numbers a second still of the same time", async () => {
    await ok("save_frame", { board: "A", file: "web.webm", time: 1 });
    await ok("save_frame", { board: "A", file: "web.webm", time: 1 });
    expect((await fs.readdir(at("A"))).filter((n) => n.endsWith(".png") && n.startsWith("web"))).toEqual(["web at 0m01.00s 2.png", "web at 0m01.00s.png"]);
  }, 30_000);

  it("says why it cannot, and leaves nothing behind", async () => {
    const was = (await fs.readdir(at("A"))).sort();
    for (const [args, words] of [
      [{ file: "clip.mp4", time: 9 }, "no frame at that time"],
      [{ file: "web.webm", time: 9 }, "no frame at that time"],
      [{ file: "pic.png", time: 0 }, "not a video"],
      [{ file: "gone.mp4", time: 0 }, "gone.mp4"],
    ] as const) {
      const r = await call("save_frame", { board: "A", ...args });
      expect([r.isError, r.content[0].text]).toEqual([true, expect.stringContaining(words)]);
    }
    expect((await fs.readdir(at("A"))).filter((n) => !n.startsWith("."))).toEqual(was.filter((n) => !n.startsWith(".")));
  }, 30_000);
});
