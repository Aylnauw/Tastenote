import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listPages } from "../mcp/src/wikiFiles";
import { buildWiki, linksIn } from "../src/store/wiki";

// The rules against a copy of a real wiki: WIKI_COPY=<folder> npx vitest run tests/wiki-copy.test.ts
// Never the real folder. Nothing of the copy is printed but counts and paths.

const root = process.env.WIKI_COPY;

/** A count of its own, sharing nothing with wiki.ts: code taken out by regex, then every [[…]]. */
const plainTargets = (text: string) =>
  [...text.replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1[ \t]*$/gm, "").replace(/(`+)(?:(?!\1)[^\n])+\1/g, "").matchAll(/\[\[([^[\]\n]+)\]\]/g)]
    .map((m) => m[1].split("|")[0].split("#")[0].trim())
    .filter(Boolean);
const nfd = (s: string) => s.normalize("NFD").toLowerCase();

describe.skipIf(!root || root.includes("/Documents/"))("a copy of the wiki", () => {
  it("reads every page without changing a byte, and counts links as a separate count does", async () => {
    const before = await listPages(root!);
    expect(before.skipped).toEqual([]);
    const times = await Promise.all(before.pages.map(async (p) => (await stat(join(root!, p.path))).mtimeMs));
    const wiki = buildWiki(before.pages);

    let links = 0;
    const back = new Map<string, Set<string>>();
    let broken = 0;
    for (const p of before.pages) {
      const mine = plainTargets(p.text);
      expect(linksIn(p.text).map((l) => l.target), p.path).toEqual(mine);
      links += mine.length;
      for (const t of mine) {
        const named = before.pages.filter((q) => nfd(q.path.split("/").pop()!.slice(0, -3)) === nfd(t));
        const to = named.find((q) => q.path.startsWith("wiki/") || q.path === "_index.md") ?? named[0];
        if (!to) broken++;
        else if (to.path !== p.path) back.set(to.path, (back.get(to.path) ?? new Set()).add(p.path));
      }
    }
    for (const p of before.pages) expect(wiki.backlinks(p.path), p.path).toEqual([...(back.get(p.path) ?? [])].sort());
    expect(before.pages.reduce((n, p) => n + wiki.broken(p.path).length, 0)).toBe(broken);

    const notes = before.pages.filter((p) => p.path.startsWith("wiki/"));
    // Every page has a title; a few of the user's have no summary line, and show none.
    expect(notes.filter((p) => !wiki.pages.get(p.path)!.title).map((p) => p.path)).toEqual([]);
    expect(notes.filter((p) => wiki.pages.get(p.path)!.summary !== "").length).toBe(notes.filter((p) => /^(Summary|요약):[ \t]*\S/m.test(p.text)).length);

    for (const [i, p] of before.pages.entries()) {
      expect(await readFile(join(root!, p.path), "utf8")).toBe(p.text);
      expect((await stat(join(root!, p.path))).mtimeMs).toBe(times[i]);
    }
    console.log(`pages ${before.pages.length} (wiki/ ${notes.length}), links ${links}, broken ${broken}, linked-to ${back.size}`);
  });
});
