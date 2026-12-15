import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commitPending } from "../../src/store/history";
import { initRepo } from "./git.js";

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
let root: string;
let client: Client;
type Res = { isError?: boolean; content: { type: string; text?: string }[] };
const connect = async (env: Record<string, string> = {}) => {
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root, ...env } as Record<string, string> }));
};
async function ok(name: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name, arguments: args })) as unknown as Res;
  if (r.isError) throw new Error(r.content[0].text);
  return JSON.parse(r.content[0].text!);
}
const git = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "core.quotePath=false", ...a], { encoding: "utf8" }).trim();
/** Newest first: "<author>|<subject>". */
const log = () => git("log", "--format=%an|%s").split("\n");
const add = (text: string, extra: Record<string, unknown> = {}) => ok("add_items", { board: "A", items: [{ type: "note", text }], ...extra });
const boardFile = () => join(root, "A", "board.json");

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-history-"));
  await fs.mkdir(join(root, "A"));
  await fs.writeFile(boardFile(), `${JSON.stringify({ version: 1, nodes: [], edges: [] }, null, 2)}\n`);
});
afterEach(async () => {
  await client.close();
  await fs.chmod(join(root, ".git"), 0o755).catch(() => {});
  await fs.rm(root, { recursive: true, force: true });
});

describe("history of Claude's writes", () => {
  it("commits the user's unsaved edits first, then Claude's work alone", async () => {
    const repo = await initRepo(root);
    await commitPending(repo);
    await fs.writeFile(boardFile(), `${JSON.stringify({ version: 1, nodes: [{ id: "u", type: "memo", position: { x: 0, y: 0 }, data: { text: "mine", author: "me" } }], edges: [] }, null, 2)}\n`);
    await fs.writeFile(join(root, "A", "u.md"), "also mine");
    await connect();
    await add("from Claude");
    expect(log().slice(0, 2)).toEqual(["Claude|Added 1 note", expect.stringMatching(/^[^|]*\|Added 1 note/)]);
    expect(log()[1].startsWith("Claude|")).toBe(false);
    expect(git("show", "--name-only", "--format=", "HEAD")).toBe("A/board.json");
    expect(git("show", "HEAD~1:A/board.json")).toContain("mine");
    expect(git("show", "HEAD~1:A/board.json")).not.toContain("from Claude");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("takes Claude's message as the subject, else writes one", async () => {
    await initRepo(root);
    await connect();
    const r = await add("x", { message: "Sketch the\nthree directions " });
    expect(log()[0]).toBe("Claude|Sketch the three directions");
    await ok("undo_change", { change: r.change });
    expect(log()[0]).toBe("Claude|Undid: added 1 note");
    await ok("create_board", { name: "새 보드" });
    expect(log()[0]).toBe("Claude|Created the board");
    expect(git("log", "-1", "--format=%(trailers:key=Tastenote-Board,valueonly)")).toBe("새 보드");
    await ok("add_items", { board: "A", items: [{ type: "link", url: "https://example.com/a" }] });
    expect(git("show", "--name-only", "--format=", "HEAD").split("\n")).toEqual(["A/board.json", "A/example.com-a.md"]);
  });

  it("writes without git", async () => {
    await initRepo(root);
    await connect({ TASTENOTE_GIT: "/nonexistent" });
    await add("x");
    expect(await fs.readFile(boardFile(), "utf8")).toContain('"x"');
    expect(() => git("rev-parse", "HEAD")).toThrow();
  });

  it("makes no repo and leaves one it was not given alone", async () => {
    await connect();
    await add("x");
    await expect(fs.stat(join(root, ".git"))).rejects.toThrow();
    execFileSync("git", ["init", "-q", root]);
    await add("y");
    expect(() => git("rev-parse", "HEAD")).toThrow();
  });

  it("what Claude did while the history could not be written is still Claude's later", async () => {
    const repo = await initRepo(root);
    await commitPending(repo);
    await connect();
    await fs.chmod(join(root, ".git"), 0o500);
    await add("kept");
    await fs.chmod(join(root, ".git"), 0o755);
    await commitPending(repo);
    expect(log()[0]).toBe("Claude|Added 1 note");
    // Taken back and brought again by the user: that is the user's doing.
    const text = await fs.readFile(boardFile(), "utf8");
    await fs.writeFile(boardFile(), `${JSON.stringify({ version: 1, nodes: [], edges: [] }, null, 2)}\n`);
    await commitPending(repo);
    await new Promise((r) => setTimeout(r, 1100));
    await fs.writeFile(join(root, "A", "x.md"), "x");
    await commitPending(repo);
    await fs.writeFile(boardFile(), text);
    await commitPending(repo);
    expect(log()[0]).not.toMatch(/^Claude/);
  });

  it("writes even when the history cannot be written", async () => {
    await initRepo(root);
    await connect();
    await fs.chmod(join(root, ".git"), 0o500);
    await add("kept");
    expect(await fs.readFile(boardFile(), "utf8")).toContain("kept");
  });
});
