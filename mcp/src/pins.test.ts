import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
const marks = fileURLToPath(new URL("../../tests/fixtures/video/marks.mp4", import.meta.url));
let root: string;
let client: Client;

const IMG = '---\nkind: "Image"\nverdict: "like"\nreason: "old words"\npins:\n  - {"id":"p-a","kind":"steal","text":"the grain","x":0.8,"y":0.2}\n  - {"id":"p-b","kind":"skip","text":"너무 센 대비"}\n---\nnote\n';
const VID = '---\nkind: "Video"\npins:\n  - {"id":"p-v","kind":"steal","text":"overshoot","x":0.8,"y":0.2,"t":0.566667}\n  - {"id":"p-w","kind":"skip","text":"the grain flicker","t":0}\n---\n';

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "tastenote-pins-mcp-"));
  const dir = join(root, "A");
  await fs.mkdir(join(dir, ".thumbs"), { recursive: true });
  const media = (id: string, file: string) => ({ id, type: "media", file, position: { x: 0, y: 0 }, tw: 200, ar: 1 });
  await fs.writeFile(join(dir, "board.json"), JSON.stringify({ version: 1, nodes: [media("m1", "a.png"), media("m2", "v.mp4")], edges: [] }));
  // 1x1 PNG, enlarged by sips so there is something to crop.
  await fs.writeFile(join(dir, "a.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  execFileSync("sips", ["-z", "600", "900", join(dir, "a.png")], { stdio: "ignore" });
  await fs.copyFile(marks, join(dir, "v.mp4"));
  await fs.writeFile(join(dir, "a.png.md"), IMG);
  await fs.writeFile(join(dir, "v.mp4.md"), VID);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
});
afterEach(async () => {
  await client.close();
  await fs.rm(root, { recursive: true, force: true });
});

type Res = { isError?: boolean; content: { type: string; text?: string; data?: string }[] };
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as unknown as Res;
const json = (r: Res, i = 0) => JSON.parse(r.content[i].text!);
const images = (r: Res) => r.content.filter((c) => c.type === "image");

describe("pins for Claude", () => {
  it("get_taste gives the pins and the earlier reasons, no likes", async () => {
    expect(json(await call("get_taste"))).toEqual({
      pins: [
        { board: "A", file: "a.png", pin: "p-a", kind: "steal", text: "the grain" },
        { board: "A", file: "a.png", pin: "p-b", kind: "skip", text: "너무 센 대비" },
        { board: "A", file: "v.mp4", pin: "p-v", kind: "steal", text: "overshoot", t: 0.566667 },
        { board: "A", file: "v.mp4", pin: "p-w", kind: "skip", text: "the grain flicker", t: 0 },
      ],
      earlierNotes: [{ board: "A", file: "a.png", note: "old words" }],
      warnings: [],
    });
  });

  it("cards carry pins and the earlier note, without verdicts, and boards count pins", async () => {
    const card = json(await call("get_board", { board: "A" })).cards[0];
    expect(card.pins.map((p: { id: string }) => p.id)).toEqual(["p-a", "p-b"]);
    expect(card.earlierNote).toBe("old words");
    expect(card).not.toHaveProperty("verdict");
    expect(card).not.toHaveProperty("reason");
    expect(card.extra.join("\n")).not.toContain("p-a");
    expect(json(await call("list_boards"))).toEqual([{ name: "A", cards: 2, steal: 2, skip: 2 }]);
  });

  it("search_references finds pin text, and filters by the kind of the matching pin", async () => {
    const files = async (args: Record<string, unknown>) => json(await call("search_references", args)).results.map((c: { file: string }) => c.file);
    expect(await files({ query: "grain" })).toEqual(["a.png", "v.mp4"]);
    expect(await files({ query: "grain", pin: "steal" })).toEqual(["a.png"]);
    expect(await files({ query: "grain", pin: "skip" })).toEqual(["v.mp4"]);
    expect(await files({ query: "", pin: "skip" })).toEqual(["a.png", "v.mp4"]);
    expect((await call("search_references", { query: "x", verdict: "like" })).isError).toBe(true);
  });

  it("get_reference with a pin returns its pictures and words", async () => {
    const still = await call("get_reference", { board: "A", file: "a.png", pin: "p-a" });
    expect(json(still, 1)).toEqual({ pin: { id: "p-a", kind: "steal", text: "the grain" }, pictures: ["crop"], spotInCrop: expect.any(Object) });
    expect(images(still)).toHaveLength(1);
    const moving = await call("get_reference", { board: "A", file: "v.mp4", pin: "p-v" });
    expect(json(moving, 1)).toMatchObject({ pin: { id: "p-v", t: 0.566667 }, pictures: ["frame", "crop"] });
    expect(images(moving)).toHaveLength(2);
    expect(json(await call("get_reference", { board: "A", file: "a.png", pin: "p-b" }), 1).pictures).toEqual(["picture"]);
    expect((await call("get_reference", { board: "A", file: "a.png", pin: "nope" })).isError).toBe(true);
  });

  it("no tool makes, changes or removes a pin or an old reason", async () => {
    const mds = async () => Promise.all(["a.png.md", "v.mp4.md"].map((f) => fs.readFile(join(root, "A", f), "utf8")));
    const before = await mds();
    await call("get_board", { board: "A" });
    const pins = [{ id: "p-z", kind: "steal", text: "claude's" }];
    for (const [name, args] of [
      ["update_items", { board: "A", items: [{ id: "m1", pins }] }],
      ["update_items", { board: "A", items: [{ id: "m1", pins: [] }] }],
      ["update_items", { board: "A", items: [{ id: "m1", text: "pins:\n  - x" }] }],
      ["add_items", { board: "A", items: [{ type: "note", text: "n", pins }] }],
      ["add_items", { board: "A", items: [{ type: "file", path: join(root, "A", "a.png"), pins }] }],
      ["remove_items", { board: "A", ids: ["m1"] }],
    ] as const) {
      expect((await call(name, args as unknown as Record<string, unknown>)).isError, name).toBe(true);
    }
    // A link whose address tries to smuggle a pin line stays one quoted value.
    const made = await call("add_items", { board: "A", items: [{ type: "link", url: 'https://example.com/?q=%0Apins:%0A  - {"id":"p-q"}' }] });
    if (!made.isError) expect(json(await call("get_taste")).pins).toHaveLength(4);
    await call("add_items", { board: "A", items: [{ type: "file", path: join(root, "A", "a.png") }] });
    await call("add_comment", { board: "A", on: "m1", text: 'pins:\n  - {"id":"p-c","kind":"steal","text":"c"}' });
    expect(await mds()).toEqual(before);
    expect(json(await call("get_taste")).pins).toHaveLength(4);
  });
});
