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
const AT = "2026-12-13T10:00:00.000Z";
let root: string;
let client: Client;
type Res = { isError?: boolean; content: { type: string; text?: string }[] };
type Item = { id: string; type: string; position: { x: number; y: number }; parentId?: string; data: Record<string, unknown>; claude?: { made?: true; change: string } };
const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as unknown as Res;
async function ok(name: string, args: Record<string, unknown>) {
  const r = await call(name, args);
  if (r.isError) throw new Error(r.content[0].text);
  return JSON.parse(r.content[0].text!);
}
const file = () => join(root, "A", "board.json");
const board = async () => JSON.parse(await fs.readFile(file(), "utf8")) as { version: 1; nodes: Item[]; edges: unknown[] };
const node = async (id: string) => (await board()).nodes.find((n) => n.id === id);
async function user(edit: (nodes: Item[]) => void) {
  const b = await board();
  edit(b.nodes);
  await fs.writeFile(file(), `${JSON.stringify(b, null, 2)}\n`);
}
async function snapshot() {
  const out: Record<string, string> = {};
  for (const e of await fs.readdir(root, { withFileTypes: true, recursive: true })) {
    const p = join(e.parentPath, e.name);
    if (e.isFile() && !p.includes("/.git/")) out[p] = `${(await fs.stat(p)).mtimeMs} ${await fs.readFile(p, "hex")}`;
  }
  return out;
}
async function refused(name: string, args: Record<string, unknown>, why?: RegExp) {
  const before = await snapshot();
  const r = await call(name, args);
  expect(r.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
  if (why) expect(r.content[0].text).toMatch(why);
  expect(await snapshot()).toEqual(before);
}

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "tastenote-comments-"));
  await fs.mkdir(join(root, "A"));
  const nodes = [
    { id: "f", position: { x: 1000, y: 0 }, width: 400, height: 300, type: "frame", data: { title: "Opener" } },
    { id: "m", position: { x: 100, y: 50 }, type: "media", file: "영상.mp4", tw: 200, ar: 1 },
    { id: "n", position: { x: 20, y: 30 }, parentId: "f", width: 184, height: 184, type: "memo", data: { text: "세 번째 컷", author: "Aylyn" } },
    { id: "t", position: { x: 208, y: 0 }, parentId: "m", type: "comment", data: { author: "Aylyn", text: "Cut two frames earlier?" } },
    { id: "done", position: { x: 5, y: 5 }, type: "comment", data: { author: "Aylyn", text: "Old", replies: [{ id: "r-1", author: "Claude", text: "Done", at: AT }], resolved: true } },
  ];
  await fs.writeFile(file(), `${JSON.stringify({ version: 1, nodes, edges: [] }, null, 2)}\n`);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: root } as Record<string, string> }));
});
afterEach(async () => {
  await client.close();
  await fs.rm(root, { recursive: true, force: true });
});

describe("threads through the server", () => {
  it("get_comments gives each thread with its words and what it sits on", async () => {
    const all = await ok("get_comments", { board: "A" });
    expect(all).toEqual([
      { id: "t", on: { id: "m", type: "card", words: "영상.mp4" }, x: 308, y: 50, resolved: false, messages: [{ author: "Aylyn", text: "Cut two frames earlier?" }] },
      { id: "done", x: 5, y: 5, resolved: true, messages: [{ author: "Aylyn", text: "Old" }, { author: "Claude", text: "Done", at: AT }] },
    ]);
    expect((await ok("get_comments", { board: "A", open: true })).map((c: Item) => c.id)).toEqual(["t"]);
    expect((await ok("get_comments", { board: "A", open: false })).map((c: Item) => c.id)).toEqual(["done"]);
  });

  it("reply_comment answers in the thread and can be undone, the user's next words stay", async () => {
    const r = await ok("reply_comment", { board: "A", comment: "t", text: "  두 프레임이면 충분해요 " });
    const t = (await node("t"))!;
    expect(t.data).toEqual({ author: "Aylyn", text: "Cut two frames earlier?", replies: [{ id: r.reply, author: "Claude", text: "두 프레임이면 충분해요", at: expect.any(String) }] });
    expect(t.claude).toMatchObject({ change: r.change });
    expect(t.claude?.made).toBeUndefined();
    await user((ns) => { (ns.find((n) => n.id === "t")!.data.replies as unknown[]).push({ id: "r-u", author: "Aylyn", text: "ok", at: AT }); });
    expect(await ok("undo_change", { change: r.change })).toMatchObject({ undone: true, kept: [] });
    expect((await node("t"))!.data.replies).toEqual([{ id: "r-u", author: "Aylyn", text: "ok", at: AT }]);
  });

  it("add_comment starts a thread on an item or a spot", async () => {
    const on = await ok("add_comment", { board: "A", on: "n", text: "Shorter?" });
    expect(await node(on.id)).toMatchObject({ type: "comment", parentId: "n", position: { x: 148, y: 8 }, data: { author: "Claude", text: "Shorter?", at: expect.any(String) }, claude: { made: true, change: on.change } });
    const free = await ok("add_comment", { board: "A", at: { x: 10, y: 900 }, text: "Here" });
    expect(await node(free.id)).toMatchObject({ position: { x: 10, y: 900 } });
    expect((await node(free.id))!.parentId).toBeUndefined();
    const inFrame = await ok("add_comment", { board: "A", at: { x: 1300, y: 200 }, text: "In the frame" });
    expect(await node(inFrame.id)).toMatchObject({ parentId: "f", position: { x: 300, y: 200 } });
    await ok("undo_change", { change: free.change });
    expect(await node(free.id)).toBeUndefined();
    // Once the user has answered, undo leaves the thread.
    await user((ns) => { ns.find((n) => n.id === on.id)!.data.replies = [{ id: "r-u", author: "Aylyn", text: "yes", at: AT }]; });
    expect(await ok("undo_change", { change: on.change })).toMatchObject({ undone: false, kept: [{ id: on.id, why: "edited" }] });
  });

  it("each forbidden action is refused and changes no bytes", async () => {
    const mine = await ok("add_comment", { board: "A", on: "n", text: "Shorter?" });
    await ok("get_board", { board: "A" });
    for (const id of ["t", mine.id]) {
      await refused("update_items", { board: "A", items: [{ id, text: "x" }] }, /comment/);
      await refused("update_items", { board: "A", items: [{ id, resolved: true }] });
      await refused("remove_items", { board: "A", ids: [id] }, /the user's|is a comment/);
    }
    await refused("reply_comment", { board: "A", comment: "t", text: "x", resolved: true });
    await refused("reply_comment", { board: "A", comment: "t", text: "x", author: "Aylyn" });
    await refused("reply_comment", { board: "A", comment: "t", text: "   " });
    await refused("reply_comment", { board: "A", comment: "t", text: "x".repeat(5001) });
    await refused("reply_comment", { board: "A", comment: "n", text: "x" }, /not a comment/);
    await refused("add_comment", { board: "A", text: "x" }, /on.*at/);
    await refused("add_comment", { board: "A", on: "n", at: { x: 1, y: 1 }, text: "x" }, /on.*at/);
    await refused("add_comment", { board: "A", on: "t", text: "x" }, /reply_comment/);
    await refused("add_comment", { board: "A", on: "gone", text: "x" }, /not on this board/);
    await refused("add_items", { board: "A", items: [{ type: "comment", text: "x" }] });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).filter((n) => !n.endsWith("_page") && /restore|resolve|delete|edit/.test(n))).toEqual([]);
  });

  it("a comment the user is still writing is not there yet", async () => {
    await user((ns) => { ns.push({ id: "w", type: "comment", position: { x: 1, y: 1 }, data: { author: "Aylyn", text: "" } }); });
    expect((await ok("get_comments", { board: "A" })).map((c: Item) => c.id)).toEqual(["t", "done"]);
    await refused("reply_comment", { board: "A", comment: "w", text: "x" }, /being written/);
  });

  it("a reply to a thread the user deleted meanwhile is an error, not a new thread", async () => {
    await ok("get_comments", { board: "A" });
    await user((ns) => { ns.splice(ns.findIndex((n) => n.id === "t"), 1); });
    await refused("reply_comment", { board: "A", comment: "t", text: "late" }, /not on this board/);
  });

  it("get_history lists the versions, and says when history is off", async () => {
    expect(await ok("get_history", { board: "A" })).toEqual({ history: "off" });
    await commitPending(await initRepo(root));
    await ok("reply_comment", { board: "A", comment: "t", text: "x" });
    await ok("add_comment", { board: "A", on: "n", text: "y", message: "Ask about the third cut" });
    const { versions } = await ok("get_history", { board: "A" });
    expect(versions.map((v: { who: string; text: string }) => [v.who, v.text])).toEqual([["claude", "Ask about the third cut"], ["claude", "Replied to a comment"], ["user", "History started"]]);
    expect(Object.keys(versions[0]).sort()).toEqual(["at", "text", "who"]);
    const head = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" });
    await ok("get_history", { board: "A" });
    expect(execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" })).toBe(head);
  });
});
