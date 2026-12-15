import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { memoryWiki } from "./memoryWiki";
import type { PageFile } from "./wiki";
import { newestPageChange, type PageChange, parsePageChange } from "./wikiChanges";

/** `root`: the opened wiki's folder, null until the user presses the button. `problem`: why it cannot be read. */
export type WikiState = { root: string | null; problem: string | null };
export type Pages = { pages: (PageFile & { mtimeMs: number })[]; skipped: [string, string][] };

/** `path`: the page's name in that commit. `claude`: Claude wrote it. */
export type PageVersion = { id: string; at: string; who: string; claude: boolean; text: string; path: string };
/** `left`: the page has changes that began outside Tastenote, so Tastenote does not commit it. */
export type PageHistory = { on: boolean; left: boolean; versions: PageVersion[] };

/** Page paths are relative to the wiki (src/store/wiki.ts says which exist). */
export interface WikiFs {
  state(): Promise<WikiState>;
  /** The one button: remembers the wiki's folder. */
  open(): Promise<WikiState>;
  pages(): Promise<Pages>;
  read(path: string): Promise<string | null>;
  /** Writes `next` only while the page reads `expected` (null: there is none yet); `current` is what it holds afterwards. */
  swap(path: string, expected: string | null, next: string): Promise<{ ok: boolean; current: string | null }>;
  /** Moves a page inside wiki/, never over another. Its links are the caller's to change. */
  rename(from: string, to: string): Promise<void>;
  /** Moves a page to the Mac's Trash, only while it reads `expected`. Rejects otherwise. */
  trash(path: string, expected: string): Promise<void>;
  /** Keeps a text that lost against the user's own, outside the wiki. */
  keep(path: string, text: string): Promise<void>;
  /** What Claude did to a page, newest first. */
  changes(path: string): Promise<PageChange[]>;
  /** Takes away a page Claude made and nobody has touched since; rejects for any other. */
  unmake(change: string): Promise<void>;
  /** Pages Tastenote wrote and has not committed to the wiki's git repository. */
  pending(): Promise<string[]>;
  /** Commits those, and nothing else, as the user's. */
  commit(message: string): Promise<void>;
  history(path: string): Promise<PageHistory>;
  /** A page's text in one commit; `path` as that commit has it. */
  version(path: string, id: string): Promise<string>;
  /** Calls `changed` shortly after a page or a folder of pages changed, this app's own writes included. Returns the way to stop. */
  watch(changed: (path: string) => void): () => void;
}

const tauriWiki = (): WikiFs => ({
  state: () => invoke<WikiState>("wiki_state"),
  open: () => invoke<WikiState>("wiki_open"),
  pages: () => invoke<Pages>("wiki_pages"),
  read: (path) => invoke<string | null>("wiki_read", { path }),
  swap: (path, expected, next) => invoke<{ ok: boolean; current: string | null }>("wiki_swap", { path, expected, next }),
  rename: (from, to) => invoke<void>("wiki_rename", { from, to }),
  trash: (path, expected) => invoke<void>("wiki_trash", { path, expected }),
  keep: (path, text) => invoke<void>("wiki_keep", { path, text }),
  changes: async (path) => (await invoke<unknown[]>("wiki_changes", { path })).flatMap((r) => parsePageChange(r) ?? []).sort(newestPageChange),
  unmake: (change) => invoke<void>("wiki_unmake", { change }),
  pending: () => invoke<string[]>("wiki_pending"),
  commit: async (message) => void (await invoke("wiki_commit", { message })),
  history: (path) => invoke<PageHistory>("wiki_history", { path }),
  version: (path, id) => invoke<string>("wiki_version", { path, id }),
  watch(changed) {
    const stop = listen<string>("wiki-changed", (e) => changed(e.payload));
    stop.catch((e: unknown) => console.error("not watching the wiki", e));
    return () => void stop.then((f) => f(), () => {});
  },
});

export const openWikiFs = (): WikiFs => (isTauri() ? tauriWiki() : memoryWiki());
