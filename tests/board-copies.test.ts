import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadBoard, pushBoard, seedDemo } from "../src/store/boards";
import { nodeFs } from "./nodeFs";

// Boards from an older version load and save with not one byte changed. Reads `BOARDS_FROM` (a
// folder of boards; the demo board without it) and works on copies: board.json and the md files as
// they are, an empty stand-in for every other file.
// BOARDS_FROM=<folder> npx vitest run tests/board-copies.test.ts

it("boards load and save with 0 byte changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "tastenote-copies-"));
  try {
    const from = process.env.BOARDS_FROM;
    if (!from) await seedDemo(nodeFs(root));
    else
      for (const d of await readdir(from, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name.startsWith(".")) continue;
        const files = (await readdir(join(from, d.name), { withFileTypes: true })).filter((f) => f.isFile());
        if (!files.some((f) => f.name === "board.json")) continue;
        await mkdir(join(root, d.name));
        for (const { name } of files) {
          const to = join(root, d.name, name);
          if (name === "board.json" || name.endsWith(".md")) await copyFile(join(from, d.name, name), to);
          else await writeFile(to, "");
        }
      }
    const boards = await readdir(root);
    expect(boards.length).toBeGreaterThan(0);
    for (const name of boards) {
      const bytes = async () => Object.fromEntries(await Promise.all((await readdir(join(root, name))).map(async (f) => [f, await readFile(join(root, name, f), "hex").catch(() => "dir")])));
      const before = await bytes();
      const fs = nodeFs(root);
      const b = await loadBoard(fs, name);
      // Nothing edited: nothing written. Then an item moved and put back, so board.json is written twice.
      const r = await pushBoard(fs, name, b.nodes, b.edges, b.known, b.base);
      expect(r.error).toBeFalsy();
      if (b.nodes.length === 0) {
        // An empty board has nothing to move; that nothing was written still counts.
        expect(await bytes()).toEqual(before);
        continue;
      }
      const [first, ...rest] = b.nodes;
      const moved = { ...first, position: { x: first.position.x + 7, y: first.position.y } };
      const one = await pushBoard(fs, name, [moved, ...rest], b.edges, r.known, r.pushed);
      expect((await bytes())["board.json"]).not.toBe(before["board.json"]);
      const two = await pushBoard(fs, name, b.nodes, b.edges, one.known, one.pushed);
      expect(one.error ?? two.error).toBeFalsy();
      const after = await bytes();
      expect(Object.keys(after).filter((f) => after[f] !== before[f]).concat(Object.keys(before).filter((f) => !(f in after)))).toEqual([]);
      console.log(`COPIES board ${boards.indexOf(name) + 1}: ${b.nodes.length} items, ${b.edges.length} arrows, ${Object.keys(before).length} files, 0 bytes changed`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
