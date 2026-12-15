import { isChangeId } from "./changes";
import { isObj } from "./merge";
import { lineChanges, merge3 } from "./textMerge";
import { accessOf } from "./wiki";
import { dropIndexLine } from "./wikiEdit";

// What Claude did to pages, one record per tool call, kept in "<references>/.wiki/changes/<id>.json",
// never inside the wiki. No browser or node imports: the app and the MCP server both load it.

/** `_index.md` around a new page: what it was, and the line (and heading) that was added. */
export type IndexChange = { before: string; after: string; line: string; heading?: string };
/** `before`: null when Claude made the page. Texts as they are on disk. */
export type PageChange = { version: 1; id: string; at: string; path: string; before: string | null; after: string; index?: IndexChange };
/** Older records go once there are more. */
export const KEEP_PAGE_CHANGES = 100;

const isIndex = (v: unknown): v is IndexChange => isObj(v) && typeof v.before === "string" && typeof v.after === "string" && typeof v.line === "string" && (v.heading === undefined || typeof v.heading === "string");

export function parsePageChange(v: unknown): PageChange | null {
  if (!isObj(v) || v.version !== 1 || !isChangeId(v.id) || typeof v.at !== "string" || Number.isNaN(Date.parse(v.at))) return null;
  if (typeof v.path !== "string" || !v.path.startsWith("wiki/") || accessOf(v.path) !== "edit") return null;
  if ((v.before !== null && typeof v.before !== "string") || typeof v.after !== "string" || (v.index !== undefined && !isIndex(v.index))) return null;
  return v as PageChange;
}

export const newestPageChange = (a: PageChange, b: PageChange): number => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1);

/**
 * The page with one change taken back. What the user changed since stays, and `kept` says so.
 * `next` null: the page goes (Claude made it and nobody touched it).
 */
export function undoText(rec: PageChange, now: string | null): { next: string | null; kept: boolean } {
  if (now === null) return { next: null, kept: false };
  if (now === rec.after) return { next: rec.before, kept: false };
  if (rec.before === null) return { next: now, kept: true };
  const m = merge3(rec.after, now, rec.before);
  return { next: m.text, kept: m.conflicts.length > 0 };
}

/** `_index.md` without the line a new page got. `name`: what the page is called now, when it was renamed since. */
export function undoIndex(c: IndexChange, now: string, name?: string): string {
  if (now === c.after) return c.before;
  const out = dropIndexLine(now, c.line, c.heading);
  return out === now && name !== undefined ? dropIndexLine(now, c.line.replace(/\[\[[^\]]*\]\]/, () => `[[${name}]]`), c.heading) : out;
}

const plain = (s: string) => s.replace(/\r\n?/g, "\n");
const count = (s: string) => (s === "" ? 0 : s.split("\n").length - (s.endsWith("\n") ? 1 : 0));

/** Line numbers (from 0) of `now` that Claude wrote in these changes and that still read as it left them. */
export function claudeLines(changes: PageChange[], now: string): number[] {
  const text = plain(now);
  const out = new Set<number>();
  for (const c of changes) {
    // A page Claude made is all its own: its panel says so, not every line.
    if (c.before === null) continue;
    const after = plain(c.after);
    const mine = new Set<number>();
    let shift = 0;
    for (const h of lineChanges(plain(c.before), after)) {
      const first = count(plain(c.before).slice(0, h.from)) + shift;
      const n = count(h.insert);
      for (let i = 0; i < n; i++) mine.add(first + i);
      shift += n - count(plain(c.before).slice(h.from, h.to));
    }
    // Where each of its lines is now, if it is there untouched.
    let [a, b] = [0, 0];
    const stay = (until: number) => {
      for (; a < until; a++, b++) if (mine.has(a)) out.add(b);
    };
    for (const h of lineChanges(after, text)) {
      stay(count(after.slice(0, h.from)));
      a += count(after.slice(h.from, h.to));
      b += count(h.insert);
    }
    stay(count(after));
  }
  return [...out].sort((x, y) => x - y);
}

/** The lines a change took away, as they were; "" when it only added some. */
export function replacedText(c: PageChange): string {
  if (c.before === null) return "";
  const before = plain(c.before);
  return lineChanges(before, plain(c.after))
    .map((h) => before.slice(h.from, h.to).trimEnd())
    .filter((t) => t.trim() !== "")
    .join("\n");
}

export function pageChangeTitle(c: PageChange): string {
  if (c.before === null) return "Claude made this page";
  let [added, removed] = [0, 0];
  const before = plain(c.before);
  for (const h of lineChanges(before, plain(c.after))) {
    added += count(h.insert);
    removed += count(before.slice(h.from, h.to));
  }
  const [verb, n] = removed === 0 ? ["added", added] : added === 0 ? ["removed", removed] : ["changed", Math.max(added, removed)];
  return `Claude ${verb} ${n} line${n === 1 ? "" : "s"}`;
}
