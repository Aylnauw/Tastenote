// Builds the MCP bundle when it is missing, so a fresh clone can run `tauri dev` and `cargo test`.
import { existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if ([...["tastenote-mcp.js", "tastenote-frame", "tastenote-speech", "tastenote-look"].map((f) => join("mcp", "dist", f)), join("src-tauri", "helper", "out", "tastenote-speech-get")].some((f) => !existsSync(join(root, f)))) {
  console.log("mcp/dist is missing the server or its picture helper: building them (npm run build:mcp)");
  execSync("npm run build:mcp", { cwd: root, stdio: "inherit" });
}
