import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nodeFs } from "./nodeFs";

// An older version's app saves a card with pins: the pin lines stay as they are. `V1_FROM` is a
// checkout of that version (git archive v1.0.0 | tar -x -C <dir>, then link node_modules into it).
// V1_FROM=<dir> npx vitest run tests/v1-pins.test.ts

const PINS = [
  "pins:",
  "# mine",
  '  - {"id":"p-a","kind":"steal","text":"글자 \\"오버슈트\\"\\n만","x":0.42,"y":0.31,"t":2.4}',
  '  - {"id":"p-b","kind":"skip","text":"camera shake"}',
  "  - written by hand",
].join("\n");

describe.skipIf(!process.env.V1_FROM)("an older app and pin lines", () => {
  it("keeps them when it changes verdict, reason and note, also over a disk edit", async () => {
    const v1 = await import(/* @vite-ignore */ join(process.env.V1_FROM!, "src/store/boards.ts"));
    const dir = await mkdtemp(join(tmpdir(), "tastenote-v1-"));
    try {
      const fs = nodeFs(join(dir, "References"));
      await v1.seedDemo(fs);
      const file = "Motion refs, Dec/APC_0057.jpg.md";
      const path = join(dir, "References", file);
      await writeFile(path, `---\nkind: "Image"\n${PINS}\n---\nbody\n`);
      const b = await v1.loadBoard(fs, "Motion refs, Dec");
      const edit = (data: object) => b.nodes.map((n: { id: string; data: object }) => (n.id === "img" ? { ...n, data: { ...n.data, ...data } } : n));
      // 1.0.0 saves with saveBoard(…, known); later versions with pushBoard(…, known, base).
      const save = async (nodes: unknown, known: unknown, base: unknown) => {
        if (!v1.pushBoard) return { known: await v1.saveBoard(fs, "Motion refs, Dec", nodes, b.edges, known), pushed: base };
        const r = await v1.pushBoard(fs, "Motion refs, Dec", nodes, b.edges, known, base);
        expect(r.error).toBeFalsy();
        return r;
      };
      const first = await save(edit({ verdict: "dislike", reason: "busy\nloud", note: "new note\n" }), b.known, b.base);
      let md = (await fs.readText(file))!;
      expect(md).toContain(PINS);
      expect(md).toContain("new note");
      // Changed on disk by the new app while the old one is open, then saved by the old one.
      await writeFile(path, md.replace('"text":"camera shake"', '"text":"the shake"'));
      await save(edit({ verdict: "like", reason: "calm", note: "newer\n" }), first.known, first.pushed);
      md = (await fs.readText(file))!;
      expect(md).toContain(PINS.replace('"text":"camera shake"', '"text":"the shake"'));
      expect(md).toContain('reason: "calm"');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
