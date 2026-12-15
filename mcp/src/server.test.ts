import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeRoot } from "./fixtures.js";
import { TOOLS } from "./tools.js";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
const indexJs = fileURLToPath(new URL("../dist/index.js", import.meta.url));

let root: string;
let isolated: string;
let client: Client;

async function connect(script: string, cwd: string) {
  const c = new Client({ name: "test", version: "0.0.0" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [script], cwd, env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
  return c;
}
type Res = { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[] };
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as unknown as Res;
const json = (r: Res) => JSON.parse(r.content[0].text!);

beforeAll(async () => {
  root = await makeRoot();
  // The bundle must run with no node_modules anywhere above it: copy it into a bare temp dir.
  isolated = await fs.mkdtemp(join(tmpdir(), "tastenote-bundle-"));
  await fs.copyFile(bundle, join(isolated, "tastenote-mcp.js"));
  client = await connect(join(isolated, "tastenote-mcp.js"), isolated);
});
afterAll(async () => {
  await client.close();
  await fs.rm(root, { recursive: true, force: true });
  await fs.rm(isolated, { recursive: true, force: true });
});

describe("bundled server", () => {
  it("starts with a shebang, and dist/index.js is the same file", async () => {
    const a = await fs.readFile(bundle, "utf8");
    expect(a.startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(await fs.readFile(indexJs, "utf8")).toBe(a);
    expect(a).not.toMatch(/from "(zod|@modelcontextprotocol[^"]*)"/);
  });

  it("lists exactly the twenty-three tools, described by TOOLS", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["add_comment", "add_items", "create_board", "create_page", "edit_page", "find_by_look", "get_board", "get_comments", "get_history", "get_page", "get_reference", "get_taste", "get_transcript", "list_boards", "list_pages", "make_transcript", "remove_items", "reply_comment", "save_frame", "search_pages", "search_references", "undo_change", "update_items"]);
    for (const t of tools) expect(t.description).toBe(TOOLS.find((x) => x.name === t.name)!.description);
  });

  it("list_boards and get_board return the refs shape", async () => {
    expect(json(await call("list_boards"))[0]).toMatchObject({ name: "A", cards: 3, steal: 0, skip: 0 });
    const b = json(await call("get_board", { board: "A" }));
    expect(b.cards).toHaveLength(3);
    expect(b.frames).toEqual(["Warm"]);
  });

  it("get_reference returns the card, and one image only when asked", async () => {
    const plain = await call("get_reference", { board: "A", file: "loop.mp4" });
    expect(plain.content).toHaveLength(1);
    expect(json(plain)).toMatchObject({ file: "loop.mp4", pins: [], earlierNote: null });
  });

  it("get_reference image:true returns one JPEG image (thumb of a video, none for a link)", async () => {
    const png = join(root, "A", ".thumbs", "loop.mp4.png");
    // a real tiny PNG so sips can read it
    await fs.writeFile(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    const r = await call("get_reference", { board: "A", file: "loop.mp4", image: true });
    const imgs = r.content.filter((c) => c.type === "image");
    expect(imgs).toHaveLength(1);
    expect(imgs[0].mimeType).toBe("image/jpeg");
    expect(Buffer.from(imgs[0].data!, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
    const none = await call("get_reference", { board: "B", file: "link.md", image: true });
    expect(none.isError).toBeFalsy();
    expect(none.content.filter((c) => c.type === "image")).toHaveLength(0);
  });

  it("get_reference image:true gives `no preview` (not an error) for unreadable images", async () => {
    await fs.writeFile(join(root, "A", "plain.jpg"), "");
    await fs.writeFile(join(root, "A", "sunset.png"), "just text");
    for (const file of ["plain.jpg", "sunset.png"]) {
      const r = await call("get_reference", { board: "A", file, image: true });
      expect(r.isError).toBeFalsy();
      expect(r.content.filter((c) => c.type === "image")).toHaveLength(0);
      expect(r.content[r.content.length - 1].text).toBe("no preview");
    }
    expect((await fs.readdir(tmpdir())).filter((n) => n.startsWith("tastenote-mcp-img-"))).toEqual([]);
  });

  it("get_reference image:true errors when the thumbnail escapes the root", async () => {
    const thumb = join(root, "A", ".thumbs", "loop.mp4.png");
    await fs.rm(thumb);
    await fs.symlink("/etc/hosts", thumb);
    const r = await call("get_reference", { board: "A", file: "loop.mp4", image: true });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/밖/);
  });

  it("get_taste and search_references return their shapes", async () => {
    const t = json(await call("get_taste"));
    expect(t).toMatchObject({ pins: [], warnings: [] });
    expect(t.earlierNotes.map((x: { file: string }) => x.file)).toEqual(["sunset.png", "one.png"]);
    const s = json(await call("search_references", { query: "crisp" }));
    expect(s.results.map((x: { file: string }) => x.file)).toEqual(["one.png"]);
  });

  it("turns bad input into isError", async () => {
    expect((await call("get_board", { board: "nope" })).isError).toBe(true);
    expect((await call("get_board", { board: "../x" })).isError).toBe(true);
    expect((await call("get_reference", { board: "A", file: "evil.png", image: true })).isError).toBe(true);
    expect((await call("search_references", { query: "x", pin: "meh" })).isError).toBe(true);
  });

  it("dist/index.js also serves", async () => {
    const c = await connect(indexJs, isolated);
    try {
      expect((await c.listTools()).tools).toHaveLength(TOOLS.length);
    } finally {
      await c.close();
    }
  });
});
