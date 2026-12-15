// The Knowledge Wiki's rules, for the app and the MCP server alike. No browser or node imports.
// src-tauri/src/wiki.rs holds the same access rule; tests/wiki-access.json keeps the two equal.

import { fold, linesOf, nfc } from "./text";
/** "edit": read and write. "read": never written. "hidden": not shown, not read, not written. */
export type Access = "edit" | "read" | "hidden";

/** `path` is relative to the wiki, with "/". Anything not listed here is hidden. */
export function accessOf(path: string): Access {
  const parts = path.split("/");
  if (path.includes("\\") || path.includes("\0") || !path.endsWith(".md")) return "hidden";
  if (parts.some((p) => p === "" || p.startsWith("."))) return "hidden";
  if (parts.length === 1) return path === "_index.md" ? "edit" : path === "log.md" ? "read" : "hidden";
  if (parts[0] === "wiki") return "edit";
  return parts[0] === "sources" || parts[0] === "history" ? "read" : "hidden";
}

/** The name links use: the file name without ".md". */
export const pageName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "").normalize("NFC");
/** What a page is called on screen: the index and the log have names of their own. */
export const openPageName = (path: string): string => (path === "_index.md" ? "Index" : path === "log.md" ? "Log" : pageName(path));
/** Two names are one page when their keys are equal: either Unicode form, any case (as a Mac's disk sees them). */
export const nameKey = fold;

export type Link = { target: string; start: number; end: number };

const LINK = /\[\[([^[\]\n]+)\]\]/g;

/** `line` with code spans blanked, so what is quoted as code is not taken for a link. Same length. */
function withoutCode(line: string): string {
  if (!line.includes("`")) return line;
  const runs = [...line.matchAll(/`+/g)].map((m) => ({ at: m.index, n: m[0].length }));
  let out = line;
  for (let i = 0; i < runs.length; i++) {
    const j = runs.findIndex((r, k) => k > i && r.n === runs[i].n);
    if (j < 0) continue;
    const end = runs[j].at + runs[j].n;
    out = out.slice(0, runs[i].at) + " ".repeat(end - runs[i].at) + out.slice(end);
    i = j;
  }
  return out;
}

/** Every `[[name]]` of a page, outside code. In `[[name|shown]]` and `[[name#part]]` the target is `name`. */
export function linksIn(text: string): Link[] {
  const out: Link[] = [];
  for (const { line, at, code } of linesOf(text)) {
    if (code || !line.includes("[[")) continue;
    for (const m of withoutCode(line).matchAll(LINK)) {
      const target = m[1].split("|")[0].split("#")[0].trim();
      if (target) out.push({ target, start: at + m.index, end: at + m.index + m[0].length });
    }
  }
  return out;
}

/** The title and the one-line summary at the top of a page; older pages say 요약. */
export function pageHead(text: string): { title: string; summary: string } {
  const head = text.replace(/^\uFEFF/, "").slice(0, 4000);
  return {
    title: /^#[ \t]+(.+?)[ \t\r]*$/m.exec(head)?.[1] ?? "",
    summary: /^(?:Summary|요약):[ \t]*(.*?)[ \t\r]*$/m.exec(head)?.[1] ?? "",
  };
}

export type PageFile = { path: string; text: string };
export type Page = PageFile & { name: string; title: string; summary: string; access: "edit" | "read"; links: string[] };
export type Wiki = {
  pages: Map<string, Page>;
  /** The page at `path`, in either Unicode form, as it is listed; null when there is none. */
  at(path: string): string | null;
  /** The page a link's target means, or null. A page that can be written wins over a read-only one. */
  resolve(target: string): string | null;
  /** Pages that link to `path`, each once, in path order. */
  backlinks(path: string): string[];
  /** Targets of `path`'s links that no page answers. */
  broken(path: string): string[];
  /** Each page's name, title and text, folded for search. */
  folded: Map<string, { head: string; text: string }>;
};

export function buildWiki(files: PageFile[]): Wiki {
  const pages = new Map<string, Page>();
  const byName = new Map<string, string>();
  const folded: Wiki["folded"] = new Map();
  for (const { path, text } of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const access = accessOf(path);
    if (access === "hidden") continue;
    const page: Page = { path, text, name: pageName(path), ...pageHead(text), access, links: linksIn(text).map((l) => l.target) };
    pages.set(path, page);
    folded.set(path, { head: fold(`${page.name} ${page.title}`), text: fold(text) });
    const key = nameKey(page.name);
    const had = byName.get(key);
    if (had === undefined || (access === "edit" && pages.get(had)!.access === "read")) byName.set(key, path);
  }
  const byPath = new Map([...pages.keys()].map((p) => [nfc(p), p]));
  const resolve = (target: string) => byName.get(nameKey(target)) ?? null;
  const back = new Map<string, string[]>();
  for (const page of pages.values()) {
    for (const to of new Set(page.links.map(resolve))) {
      if (to === null || to === page.path) continue;
      const list = back.get(to);
      if (list) list.push(page.path);
      else back.set(to, [page.path]);
    }
  }
  return {
    pages,
    folded,
    at: (path) => (pages.has(path) ? path : (byPath.get(nfc(path)) ?? null)),
    resolve,
    backlinks: (path) => back.get(path) ?? [],
    broken: (path) => (pages.get(path)?.links ?? []).filter((t) => resolve(t) === null),
  };
}

/** `named`: the words are in its name, title or summary, not only in its text. */
export type PageHit = { path: string; title: string; line: string; named: boolean };

/** Pages holding every word of the query. Name and title matches come first, read-only pages last. */
export function searchPages(wiki: Wiki, query: string, limit = 30): PageHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const found: { page: Page; score: number; inHead: boolean }[] = [];
  for (const page of wiki.pages.values()) {
    const { head, text } = wiki.folded.get(page.path)!;
    const inHead = words.every((w) => head.includes(w));
    if (!inHead && !words.every((w) => head.includes(w) || text.includes(w))) continue;
    const score = (inHead ? (head.startsWith(words[0]) ? 0 : 1) : 2) + (page.access === "read" ? 3 : 0);
    found.push({ page, score, inHead });
  }
  // Pages come in path order and the sort keeps it among equals.
  return found
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map(({ page, inHead }) => ({
      path: page.path,
      title: page.title || page.name,
      named: inHead,
      line: inHead ? page.summary : (page.text.split("\n").find((l) => fold(l).includes(words.find((w) => !wiki.folded.get(page.path)!.head.includes(w))!)) ?? "").trim(),
    }));
}
