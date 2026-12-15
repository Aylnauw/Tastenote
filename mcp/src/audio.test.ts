import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
let root: string;
let dir: string;
let client: Client;

/** A silent 16-bit mono WAV of `seconds`. */
function wav(seconds: number): Buffer {
  const rate = 8000;
  const data = Math.round(rate * seconds) * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  return b;
}

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "tastenote-audio-mcp-"));
  dir = join(root, "A");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, "board.json"), JSON.stringify({ version: 1, nodes: [{ id: "m1", type: "media", file: "talk.wav", position: { x: 0, y: 0 }, tw: 280, ar: 64 / 280 }], edges: [] }));
  await fs.writeFile(join(dir, "talk.wav"), wav(3));
  await fs.writeFile(join(dir, "talk.wav.md"), '---\nkind: "Audio"\nsource: "https://a.example/talk"\n---\nthe way she pauses\n');
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
});
afterEach(async () => {
  await client.close();
  await fs.rm(root, { recursive: true, force: true });
});

const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  return (r.content as { type: string; text: string }[]).map((c) => c.text);
};

describe("an audio card for Claude", () => {
  it("has its kind, length and source on the board and on its own", async () => {
    const board = JSON.parse((await call("get_board", { board: "A" }))[0]);
    expect(board.cards[0]).toMatchObject({ file: "talk.wav", kind: "Audio", length: 3, source: "https://a.example/talk", note: "the way she pauses", w: 280, h: 64 });
    const one = await call("get_reference", { board: "A", file: "talk.wav" });
    expect(JSON.parse(one[0])).toMatchObject({ kind: "Audio", length: 3 });
    expect(one).toHaveLength(1);
  });
  it("has no length when the file is not one macOS can read", async () => {
    await fs.writeFile(join(dir, "talk.wav"), "not sound");
    const board = JSON.parse((await call("get_board", { board: "A" }))[0]);
    expect(board.cards[0]).toMatchObject({ kind: "Audio" });
    expect(board.cards[0]).not.toHaveProperty("length");
  });
  it("is added from a sound file on this Mac as a low, wide card", async () => {
    const source = join(root, "voice.wav");
    await fs.writeFile(source, wav(1));
    const out = JSON.parse((await call("add_items", { board: "A", items: [{ type: "file", path: source }] }))[0]);
    const board = JSON.parse((await call("get_board", { board: "A" }))[0]);
    const added = board.cards.find((c: { id: string }) => c.id === out.items[0].id);
    expect(added).toMatchObject({ file: "voice.wav", kind: "Audio", length: 1, w: 280, h: 64 });
  });
});
