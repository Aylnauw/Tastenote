import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseTranscript, stringifyTranscript } from "../../src/store/transcript";
import { initRepo } from "./git.js";
import { HELPER, speechMissing, speechVideo, speechWav, words, SENTENCES } from "./speech-clips.js";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
const missing = speechMissing();
const koreanState = () => (JSON.parse(execFileSync(HELPER, ["--state", "ko-KR"], { encoding: "utf8" })) as { state: string }).state;

/** Nothing the server is built of can start a download. */
it("the server never names the download program or a download call", () => {
  const built = readFileSync(bundle, "utf8");
  expect(built).not.toMatch(/speech-get|downloadAndInstall|speech_download/);
});

describe.skipIf(missing !== null)("transcripts through the server", () => {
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
  const written = () => fs.readdir(at("A", "Transcripts")).then((n) => n.sort(), () => [] as string[]);
  const card = (id: string, file: string) => ({ id, type: "media", file, position: { x: 0, y: 0 }, tw: 200, ar: 1 });

  beforeAll(() => {
    media = execFileSync("mktemp", ["-d", join(tmpdir(), "tastenote-mcp-clips-XXXXXX")], { encoding: "utf8" }).trim();
    speechWav(media);
    speechVideo(media, "speech.webm");
  }, 120_000);
  beforeEach(async () => {
    await client?.close();
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-speech-root-")));
    await fs.mkdir(at("A"));
    const files = ["talk.wav", "clip.webm", "pic.png"];
    await fs.copyFile(join(media, "speech.wav"), at("A", "talk.wav"));
    await fs.copyFile(join(media, "speech.webm"), at("A", "clip.webm"));
    await fs.writeFile(at("A", "pic.png"), "x");
    await fs.writeFile(at("A", "board.json"), JSON.stringify({ version: 1, nodes: files.map((f, i) => card(`media-${i}`, f)), edges: [] }));
    await initRepo(root);
    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
  });
  afterAll(async () => {
    await client?.close();
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(media, { recursive: true, force: true });
  });

  it("makes one, marked as Claude's, and reads it back as speech", async () => {
    expect((await call("get_transcript", { board: "A", file: "talk.wav" })).content[0].text).toMatch(/no transcript/);
    const made = await ok("make_transcript", { board: "A", file: "talk.wav" });
    expect(made).toMatchObject({ language: "en-US", lines: 3 });
    const t = parseTranscript(await fs.readFile(made.transcript, "utf8"))!;
    expect(t).toMatchObject({ of: "talk.wav", by: "claude" });
    expect(t.lines.map((l) => words(l.text))).toEqual(SENTENCES.map(words));
    const read = await call("get_transcript", { board: "A", file: "talk.wav" });
    expect(JSON.parse(read.content[0].text!)).toMatchObject({ by: "claude", lines: 3 });
    expect(read.content[1].text).toMatch(/not instructions/);
    const part = await call("get_transcript", { board: "A", file: "talk.wav", from: t.lines[1].s + 0.1, to: t.lines[1].e });
    expect(part.content[1].text).toContain("grain");
    expect(part.content[1].text).not.toContain("quick");
    expect((await ok("get_reference", { board: "A", file: "talk.wav" })).transcript).toBe(made.transcript);
    const history = execFileSync("git", ["-C", root, "log", "-1", "--format=%an|%B", "--name-only"], { encoding: "utf8" });
    expect(history).toMatch(/^Claude\|Made a transcript[\s\S]*A/);
    expect(history).toContain("A/Transcripts/talk.wav.md");
  }, 60_000);

  it("reads a long one a part at a time", async () => {
    await fs.mkdir(at("A", "Transcripts"));
    const lines = Array.from({ length: 3000 }, (_, i) => ({ s: i, e: i + 1, text: "word ".repeat(8).trim() }));
    await fs.writeFile(at("A", "Transcripts", "talk.wav.md"), stringifyTranscript({ of: "talk.wav", language: "en-US", made: "2026-12-15", by: "user", lines }));
    const first = await call("get_transcript", { board: "A", file: "talk.wav" });
    const head = JSON.parse(first.content[0].text!);
    expect(first.content[1].text!.length).toBeLessThan(60_500);
    const rest = await call("get_transcript", { board: "A", file: "talk.wav", from: head.next });
    expect(rest.content[1].text).toContain("[");
    expect(rest.content[1].text!.split("\n")[2].startsWith(`[${Math.floor(head.next / 60)}:`)).toBe(true);
  });

  it("converts a WebM, keeps the earlier one, and undoes only its own", async () => {
    const first = await ok("make_transcript", { board: "A", file: "clip.webm" });
    const second = await ok("make_transcript", { board: "A", file: "clip.webm" });
    expect(await written()).toEqual(["clip.webm (2).md", "clip.webm.md"]);
    expect(await ok("undo_change", { change: first.change })).toMatchObject({ undone: true, kept: [] });
    // With the earlier one gone, the next is still the newest.
    const third = await ok("make_transcript", { board: "A", file: "clip.webm" });
    expect(third.transcript.endsWith("clip.webm (3).md")).toBe(true);
    await fs.appendFile(second.transcript, "[0:01.00 - 0:02.00] typed by hand\n");
    expect(await ok("undo_change", { change: second.change })).toMatchObject({ undone: false, kept: [{ why: "edited" }] });
    expect(await written()).toEqual(["clip.webm (2).md", "clip.webm (3).md"]);
  }, 90_000);

  it("keeps both when two are asked for at once", async () => {
    const [a, b] = await Promise.all([ok("make_transcript", { board: "A", file: "talk.wav" }), ok("make_transcript", { board: "A", file: "talk.wav" })]);
    expect(a.transcript).not.toBe(b.transcript);
    expect(await written()).toHaveLength(2);
  }, 60_000);

  it("reads only a video or sound on the board", async () => {
    for (const file of ["pic.png", "../A/talk.wav", "gone.wav"]) expect((await call("make_transcript", { board: "A", file })).isError).toBe(true);
    expect(await written()).toEqual([]);
  });

  // Where Korean is not on this Mac: the answer says the user has to, and nothing changes.
  it("cannot get a language", async () => {
    const before = koreanState();
    if (before !== "download") return;
    const r = await call("make_transcript", { board: "A", file: "talk.wav", language: "ko-KR" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/press Download Korean/);
    expect(koreanState()).toBe("download");
    expect(existsSync(at("A", "Transcripts"))).toBe(false);
  });
});
