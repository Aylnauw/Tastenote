// The app's lock (Rust) against the MCP server's (Node): each adds 250 to one number through swapText.
// Run: node scripts/stress-lock.mjs   (Node 22.18+ runs the .ts import as it is)
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { swapText } from "../mcp/src/lock.ts";

const root = await mkdtemp(join(tmpdir(), "tastenote-stress-lock-"));
const file = join(root, "A", "n");
await mkdir(join(root, "A"));
await writeFile(file, "0");

const rust = new Promise((done, fail) => {
  const p = spawn("cargo", ["test", "--quiet", "lock_contender", "--", "--ignored"], {
    cwd: fileURLToPath(new URL("../src-tauri", import.meta.url)),
    env: { ...process.env, STRESS_ROOT: root },
    stdio: ["ignore", "ignore", "inherit"],
  });
  p.on("exit", (c) => (c === 0 ? done() : fail(new Error(`cargo test: ${c}`))));
});
// Start once Rust has begun, so the two really overlap.
while ((await readFile(file, "utf8")) === "0") await new Promise((r) => setTimeout(r, 1));
const before = Number(await readFile(file, "utf8"));
let missed = 0;
for (let i = 0; i < 250; i++) {
  let now = await readFile(file, "utf8");
  for (;;) {
    const r = await swapText(file, now, String(Number(now) + 1));
    if (r.ok) break;
    missed++;
    now = r.current;
  }
}
await rust;
const total = Number(await readFile(file, "utf8"));
console.log(`${total}/500 (Rust was at ${before} when Node began, Node retried ${missed} times), left in the folder: ${await readdir(join(root, "A"))}`);
await rm(root, { recursive: true });
process.exit(total === 500 ? 0 : 1);
