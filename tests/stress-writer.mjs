// The other process of tests/stress.test.ts: adds and edits its own notes, 250 writes, each under the lock.
// Run as: node tests/stress-writer.mjs <board folder>
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { withBoardLock, writeAtomic } from "../mcp/src/lock.ts";

const dir = process.argv[2];
const path = join(dir, "board.json");
for (let i = 0; i < 250; i++) {
  await withBoardLock(dir, async () => {
    const b = JSON.parse(await readFile(path, "utf8"));
    b.nodes.push({ id: `memo-c${i}`, position: { x: i, y: 0 }, width: 184, height: 184, type: "memo", data: { text: `c${i}`, author: "Claude" } });
    const shared = b.nodes.find((n) => n.id === "shared");
    shared.position = { x: i + 1, y: 0 };
    await writeAtomic(path, `${JSON.stringify(b, null, 2)}\n`);
  });
  // A pause, so the two writers take turns instead of one running to the end first.
  await new Promise((r) => setTimeout(r, Math.random() * 4));
}
