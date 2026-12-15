import { access, mkdir, realpath, rename, writeFile } from "node:fs/promises";
import { watch } from "node:fs";
import { join, resolve } from "node:path";
import { keepText, listPages, openedWiki, OWN, pagePath, readPage, swapPage, withWikiLock } from "../mcp/src/wikiFiles";
import { records, unmake } from "../mcp/src/wiki";
import { commit, mine, pageHistory, pending, showVersion, wrote } from "../mcp/src/wikiGit";
import { accessOf } from "../src/store/wiki";
import type { WikiFs } from "../src/store/wikiFs";

/** Test-only WikiFs on the real disk. `refs`: the references root; `folder`: what the open button opens, never the real wiki. */
export function nodeWiki(refs: string, folder?: string): WikiFs {
  if (folder && resolve(folder).includes("/Documents/")) throw new Error("use a scratch copy of the wiki");
  // A copied references folder brings its ".wiki/root" along, which names the real wiki: only `folder` ever counts as open.
  const root = async () => {
    const at = await openedWiki(refs);
    return at && folder && (await realpath(at)) === (await realpath(folder)) ? at : null;
  };
  const opened = async () => {
    const at = await root();
    if (!at) throw new Error("the wiki is not open");
    return at;
  };
  const state = async () => ({ root: await root(), problem: null });
  return {
    state,
    async open() {
      if (!folder) return { root: null, problem: "no wiki folder was set" };
      await mkdir(join(refs, OWN), { recursive: true });
      await writeFile(join(refs, OWN, "root"), `${resolve(folder)}\n`);
      return state();
    },
    pages: async () => listPages(await opened()),
    read: async (path) => readPage(await opened(), path),
    swap: async (path, expected, next) => swapPage(refs, await opened(), path, expected, next),
    keep: (path, text) => keepText(refs, path, text),
    // Only the app renames (src-tauri/src/wiki.rs); the MCP server has no such function.
    async rename(from, to) {
      const at = await opened();
      if (![from, to].every((p) => p.startsWith("wiki/") && accessOf(p) === "edit")) throw new Error("only pages in wiki/ are renamed");
      const [f, t] = [await pagePath(at, from), await pagePath(at, to)];
      await withWikiLock(refs, async () => {
        const text = await readPage(at, from);
        const isMine = (await mine(join(refs, OWN), at, from, text)) && (await mine(join(refs, OWN), at, to, null));
        if (from.toLowerCase() !== to.toLowerCase() && (await access(t).then(() => true, () => false))) throw new Error(`there is already a page at ${to}`);
        await rename(f, t);
        await wrote(join(refs, OWN), to, isMine, text, from);
        await wrote(join(refs, OWN), from, isMine, null);
        for (const r of await records(refs)) if (r.path === from) await writeFile(join(refs, OWN, "changes", `${r.id}.json`), JSON.stringify({ ...r, path: to }));
      });
    },
    // As src-tauri/src/wiki.rs, with a folder for the Trash.
    async trash(path, expected) {
      const at = await opened();
      if (!path.startsWith("wiki/")) throw new Error("only pages in wiki/ are deleted");
      const file = await pagePath(at, path);
      await withWikiLock(refs, async () => {
        if ((await readPage(at, path)) !== expected) throw new Error("the page has just changed on disk; look at it again first");
        const isMine = await mine(join(refs, OWN), at, path, expected);
        await mkdir(join(refs, OWN, "trash"), { recursive: true });
        await rename(file, join(refs, OWN, "trash", `${Date.now()}-${path.split("/").pop()}`));
        await wrote(join(refs, OWN), path, isMine, null);
      });
    },
    changes: async (path) => (await records(refs)).filter((r) => r.path === path),
    async unmake(change) {
      const at = await opened();
      const rec = (await records(refs)).find((r) => r.id === change);
      if (!rec) throw new Error(`no change ${change}`);
      await withWikiLock(refs, () => unmake(refs, at, { ...rec, index: undefined }));
    },
    pending: async () => Object.keys(await pending(join(refs, OWN))),
    async commit(message) {
      const at = await opened();
      await withWikiLock(refs, () => commit(join(refs, OWN), at, message, "user", (rel) => readPage(at, rel)));
    },
    async history(path) {
      const at = await opened();
      return pageHistory(join(refs, OWN), at, path, await readPage(at, path));
    },
    version: async (path, id) => showVersion(await opened(), id, path),
    watch(changed) {
      if (!folder) return () => {};
      const w = watch(resolve(folder), { recursive: true }, (_e, f) => {
        if (f && !f.split("/").some((p) => p.startsWith("."))) changed(f);
      });
      return () => w.close();
    },
  };
}
