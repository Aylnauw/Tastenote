// The app's git (Rust) against the MCP server's (Node) on one history: 60 commits of the app's own,
// 60 of Claude's, at once. The app's saves against the server are in mcp/src/stress.test.ts.
// Run: npm run build:mcp && node scripts/stress-history.mjs
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const req = createRequire(here("mcp/package.json"));
const { Client } = await import(pathToFileURL(req.resolve("@modelcontextprotocol/sdk/client/index.js")));
const { StdioClientTransport } = await import(pathToFileURL(req.resolve("@modelcontextprotocol/sdk/client/stdio.js")));

const root = await mkdtemp(join(tmpdir(), "tastenote-stress-both-"));
const git = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" }).trim();
git("init", "-q");
git("config", "tastenote.history", "true");
for (const b of ["R", "S"]) {
  await mkdir(join(root, b));
  await writeFile(join(root, b, "board.json"), `${JSON.stringify({ version: 1, nodes: [], edges: [] }, null, 2)}\n`);
}
const cargo = (args, env) => new Promise((done, fail) => {
  const p = spawn("cargo", ["test", "--quiet", ...args], { cwd: here("src-tauri"), env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "inherit"] });
  p.on("exit", (c) => (c === 0 ? done() : fail(new Error(`cargo test: ${c}`))));
});
await cargo(["--no-run"], {});
const client = new Client({ name: "stress", version: "0.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [here("mcp/dist/tastenote-mcp.js")], env: { ...process.env, TASTENOTE_ROOT: root } }));
const rust = cargo(["history_contender", "--", "--ignored"], { STRESS_ROOT: root });
const turns = [];
while (!(await readFile(join(root, "R", "n.md"), "utf8").catch(() => ""))) await new Promise((r) => setTimeout(r, 1));
for (let i = 0; i < 60; i++) {
  const r = await client.callTool({ name: "add_items", arguments: { board: "S", items: [{ type: "note", text: `c${i}`, x: i * 200, y: 0 }] } });
  if (r.isError) throw new Error(r.content[0].text);
  turns.push(await readFile(join(root, "R", "n.md"), "utf8"));
}
await rust;
await client.close();

const nodes = JSON.parse(await readFile(join(root, "S", "board.json"), "utf8")).nodes.length;
const rusts = git("log", "--format=%s", "--grep=^rust").split("\n").length;
const claudes = git("log", "--format=%H", "--author=claude@tastenote.local").split("\n");
// Claude's commits hold Claude's board only.
const clean = claudes.every((h) => git("show", "--name-only", "--format=", h) === "S/board.json");
git("fsck", "--strict", "--no-progress");
const left = (await readdir(root, { recursive: true })).filter((f) => /(\.lock(\.break)?|tastenote-index|\.tmp)$/.test(f));
console.log(`${nodes}/60 notes, ${rusts}/60 app commits, ${claudes.length}/60 Claude commits (${new Set(turns).size} turns met), only its own: ${clean}, locks left: ${left.length}, status: ${git("status", "--porcelain", "-uno") || "clean"}, fsck clean`);
await rm(root, { recursive: true });
process.exit(nodes === 60 && rusts === 60 && claudes.length === 60 && clean && left.length === 0 ? 0 : 1);
