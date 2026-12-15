import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createPageSync, plain } from "../src/wiki/pageSync";
import { nodeWiki } from "./nodeWiki";

// Every page opened, closed and edited through the app's own save path, on a real folder: the
// made-up wiki, or WIKI_COPY=<copy of a real one>. Compared as bytes.

const from = process.env.WIKI_COPY ?? fileURLToPath(new URL("fixtures/wiki", import.meta.url));

it("opening and closing changes 0 bytes; one edited line changes only that line", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "tastenote-roundtrip-"));
  try {
    const root = join(tmp, "wiki");
    await mkdir(join(tmp, "refs"));
    await cp(from, root, { recursive: true, filter: (p) => !p.endsWith("/.git") && !p.endsWith("/skills") });
    const all = async () => new Map(await Promise.all((await readdir(root, { withFileTypes: true, recursive: true })).filter((d) => d.isFile()).map(async (d) => [join(d.parentPath, d.name), await readFile(join(d.parentPath, d.name), "latin1")] as const)));
    const fs = nodeWiki(join(tmp, "refs"), root);
    await fs.open();
    const before = await all();
    const { pages, skipped } = await fs.pages();
    expect(skipped).toEqual([]);
    const open = (path: string, text: string) => {
      const editor = { text: plain(text) };
      return { editor, sync: createPageSync({ path, base: text, fs, get: () => editor.text, apply: (t) => void (editor.text = t), busy: () => false, onConflict: () => {} }) };
    };
    for (const p of pages) {
      const { sync } = open(p.path, p.text);
      await sync.check();
      await sync.save(true);
    }
    expect(await all()).toEqual(before);

    let edited = 0;
    for (const p of pages.filter((x) => x.path.startsWith("wiki/") || x.path === "_index.md")) {
      const { editor, sync } = open(p.path, p.text);
      const lines = editor.text.split("\n");
      const at = Math.floor(lines.length / 2);
      lines[at] += " 고침";
      editor.text = lines.join("\n");
      await sync.save();
      const now = (await readFile(join(root, p.path), "utf8")).split("\n");
      const was = p.text.split("\n");
      expect(now.length, p.path).toBe(was.length);
      expect(now.flatMap((l, i) => (l === was[i] ? [] : [i])), p.path).toEqual([at]);
      edited++;
    }
    // Nothing but those pages changed.
    const after = await all();
    expect([...after].filter(([k, v]) => before.get(k) !== v)).toHaveLength(edited);
    expect(after.size).toBe(before.size);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}, 60_000);
