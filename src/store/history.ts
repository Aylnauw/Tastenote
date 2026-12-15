// The boards' history: a local git repo in the references root, never pushed. Everything history
// decides is here; the app (src-tauri/src/history.rs) and the MCP server (mcp/src/git.ts) only run
// git. No browser or node imports: both load it.

import { entriesOf, sayItems } from "./changes";
import { isObj, liftOrphans, parseBoard, type Raw, type RawBoard, REPLIES, same, unitsOf } from "./merge";
import { TRANSCRIPTS_DIR } from "./transcript";
import { SAVED_DIR } from "./savedFiles";
import { nfc } from "./text";

export type Who = "user" | "claude";
export type Staged = { status: "A" | "M" | "D" | "R"; path: string; from?: string };

export interface Repo {
  /** Stages every tracked file that differs (a folder renamed in case only included) and says what is staged. */
  stage(): Promise<Staged[]>;
  /** A file's text at `rev`; "" for `rev` reads what `stage` staged. Null when it is not there. */
  show(rev: string, path: string): Promise<string | null>;
  /** The files of folder `dir` at `rev`: name and text. */
  files(rev: string, dir: string): Promise<[string, string][]>;
  /** Commits these paths as `stage` left them (one that is gone, as deleted) and nothing else; null when none differs. Returns the commit id. */
  commit(paths: string[], message: string, who: Who): Promise<string | null>;
  /** `LOG_FORMAT` records, newest first; "" before the first commit. */
  log(): Promise<string>;
}

export const CLAUDE_EMAIL = "claude@tastenote.local";
export const USER_EMAIL = "you@tastenote.local";

/** What history keeps: words and layouts. Pictures, previews and every hidden file stay out. */
export function tracked(path: string): boolean {
  if (path === ".gitignore") return true;
  const parts = path.split("/");
  const name = parts[parts.length - 1];
  return !parts.some((p) => p.startsWith(".")) && (name === "board.json" || name.endsWith(".md"));
}

/** The same rule for someone using git there by hand. */
export const IGNORE = "*\n!*/\n!*.md\n!board.json\n.*\n!.gitignore\n";

/** One record per commit: id, time, author address, subject, and the Board, New and Renamed-From trailers. */
export const LOG_FORMAT =
  "%x1e%H%x1f%aI%x1f%ae%x1f%s%x1f%(trailers:key=Tastenote-Board,valueonly,separator=)%x1f%(trailers:key=Tastenote-New,valueonly,separator=)%x1f%(trailers:key=Tastenote-Renamed-From,valueonly,separator=)";

// ---------- words ----------

/** A board.json as read for wording: null when there is none. */
const read = (text: string | null): RawBoard | null | "broken" => (text === null ? null : (parseBoard(text) ?? "broken"));

/** What happened to a thread, when it is no plain edit of its words. */
function threadChange(b: Map<string, Raw>, a: Map<string, Raw>): "replied to" | "resolved" | null {
  if (!b.has("data.resolved") && a.has("data.resolved")) return "resolved";
  const count = (m: Map<string, Raw>) => ((m.get(REPLIES)?.replies as unknown[] | undefined) ?? []).length;
  const rest = [...new Set([...b.keys(), ...a.keys()])].every((u) => u === REPLIES || u === "claude" || u === "data.at" || same(a.get(u), b.get(u)));
  return rest && count(a) > count(b) ? "replied to" : null;
}

const MOVED = new Set(["place", "size", "tw", "ar", "claude"]);
const mdOf = (n: Raw) => (typeof n.file === "string" ? (n.file.endsWith(".md") ? n.file : `${n.file}.md`) : "");

/** "Added 2 notes", "Moved 3 items", "Changed 1 card". `md`: the card mds that changed. */
export function describe(before: RawBoard | null | "broken", after: RawBoard | null | "broken", md: string[]): string {
  if (before === "broken" || after === "broken") return "Changed the board";
  if (!before) return "Created the board";
  if (!after) return "Deleted the board";
  const groups: Record<"added" | "removed" | "moved" | "changed" | "replied to" | "resolved", { kind: "node" | "edge"; item: Raw }[]> = { added: [], removed: [], moved: [], changed: [], "replied to": [], resolved: [] };
  for (const e of entriesOf(before, after)) {
    const item = (e.after ?? e.before)!;
    if (!e.before) groups.added.push({ kind: e.kind, item });
    else if (!e.after) groups.removed.push({ kind: e.kind, item });
    else {
      const [b, a] = [unitsOf(e.before), unitsOf(e.after)];
      const moved = [...new Set([...b.keys(), ...a.keys()])].every((u) => MOVED.has(u) || same(a.get(u), b.get(u)));
      groups[moved ? "moved" : ((item.type === "comment" && threadChange(b, a)) || "changed")].push({ kind: e.kind, item });
    }
  }
  // A card added or removed here is named once; one whose md changed is a change to it.
  const named = new Set([...groups.added, ...groups.removed, ...groups.changed].map((x) => nfc(mdOf(x.item))));
  const cards = md.filter((f) => !named.has(nfc(f))).length;
  const parts = (["added", "removed", "changed", "replied to", "resolved", "moved"] as const).flatMap((k) => (groups[k].length ? [`${k} ${sayItems(groups[k])}`] : []));
  if (cards) parts.push(`changed ${cards} ${cards === 1 ? "card" : "cards"}`);
  const text = parts.join(", ") || "changed the board";
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * Whether all that changed is Claude's work that never got its own commit (git failed then): every
 * item carries a mark newer than the last commit, and so do the cards whose md changed.
 */
function claudesOwn(before: RawBoard, after: RawBoard, md: string[], last: number): boolean {
  const entries = entriesOf(before, after);
  const fresh = (e: (typeof entries)[number]) => isObj(e.after?.claude) && !same(e.after.claude, e.before?.claude) && Date.parse(String(e.after.claude.at)) >= last;
  const cards = new Set(entries.flatMap((e) => (e.after ? [nfc(mdOf(e.after))] : [])));
  return entries.length > 0 && entries.every(fresh) && md.every((f) => cards.has(nfc(f)));
}

// ---------- commits ----------

/** The board a path belongs to; "" for a file in the root. */
const boardOf = (path: string) => (path.includes("/") ? path.slice(0, path.indexOf("/")) : "");
const fileOf = (path: string) => path.slice(path.indexOf("/") + 1);

/** A commit message: what happened, then what `boardHistory` finds the commit by. */
export function commitMessage(text: string, board: string, { isNew = false, from = "" } = {}): string {
  const subject = text.replace(/[\p{Cc}\s]+/gu, " ").trim() || "Changed the board";
  return `${subject}\n\nTastenote-Board: ${board}\n${isNew ? "Tastenote-New: 1\n" : ""}${from ? `Tastenote-Renamed-From: ${from}\n` : ""}`;
}

/** One commit per board with changes; returns how many were made. The caller holds the history lock. `said`: what to call it for one board. */
export async function commitPending(repo: Repo, who: Who = "user", said?: { board: string; text: string }): Promise<number> {
  const staged = await repo.stage();
  if (staged.length === 0) return 0;
  const log = await repo.log();
  const fresh = log === "";
  const last = Date.parse(log.split("\x1f", 2)[1] ?? "");
  // A folder renamed: its board.json went from one folder to another.
  const renamed = new Map<string, string>();
  for (const s of staged) if (s.from && fileOf(s.path) === "board.json" && fileOf(s.from) === "board.json") renamed.set(boardOf(s.from), boardOf(s.path));
  const changes: Staged[] = staged.flatMap((s): Staged[] => {
    if (!s.from || boardOf(s.from) === boardOf(s.path) || renamed.get(boardOf(s.from)) === boardOf(s.path)) return [s];
    // Alike files in two folders that were not renamed: one went, one came.
    return [{ status: "D", path: s.from }, { status: "A", path: s.path }];
  });
  const groups = new Map<string, Staged[]>();
  for (const s of changes) groups.set(boardOf(s.path), [...(groups.get(boardOf(s.path)) ?? []), s]);

  let made = 0;
  for (const [board, list] of groups) {
    const json = board ? `${board}/board.json` : "";
    const own = list.find((s) => s.path === json);
    const from = own?.from ? boardOf(own.from) : "";
    const isNew = own?.status === "A";
    let text = "Changed files";
    let by = who;
    if (board) {
      // A page's saved text is not a card's note.
      const saved = (path: string) => fileOf(path).startsWith(`${SAVED_DIR}/`);
      const transcript = (path: string) => fileOf(path).startsWith(`${TRANSCRIPTS_DIR}/`);
      const md = list.filter((s) => s.path.endsWith(".md") && !saved(s.path) && !transcript(s.path) && s.status !== "D" && !(s.status === "R" && from)).map((s) => fileOf(s.path));
      const [before, after] = await Promise.all([repo.show("HEAD", from ? `${from}/board.json` : json), repo.show("", json)]);
      if (fresh) text = "History started";
      else if (from) text = `Renamed from "${nfc(from)}"${before === after && md.length === 0 ? "" : `, ${describe(read(before), read(after), md).toLowerCase()}`}`;
      else if (list.every((s) => saved(s.path))) text = "Saved a page's text";
      else if (list.every((s) => transcript(s.path))) text = "Saved a transcript";
      else {
        const [b, a] = [read(before), read(after)];
        text = describe(b, a, md);
        if (b && a && b !== "broken" && a !== "broken" && claudesOwn(b, a, md, last)) by = "claude";
      }
    }
    if (said && board && nfc(board) === nfc(said.board)) [text, by] = [said.text, who];
    const paths = list.flatMap((s) => (s.from ? [s.from, s.path] : [s.path]));
    if (await repo.commit(paths, commitMessage(text, board, { isNew, from }), by)) made++;
  }
  return made;
}

// ---------- the list ----------

/** `board`: the folder's name at that time. */
export type Version = { id: string; at: string; who: Who; text: string; board: string };

/** This board's commits, newest first, through renames, back to where it was made. */
export async function boardHistory(repo: Repo, board: string): Promise<Version[]> {
  const out: Version[] = [];
  let name = nfc(board);
  for (const record of (await repo.log()).split("\x1e")) {
    const [id, at, email, text, of = "", isNew = "", from = ""] = record.trim().split("\x1f");
    if (nfc(of) !== name) continue;
    out.push({ id, at, who: email === CLAUDE_EMAIL ? "claude" : "user", text, board: of });
    if (from) name = nfc(from);
    else if (isNew) break;
  }
  return out;
}

/** A board as a version holds it: board.json's text and each md's. */
export async function readVersion(repo: Repo, v: Pick<Version, "id" | "board">): Promise<{ board: string | null; md: Map<string, string> }> {
  const files = new Map(await repo.files(v.id, v.board));
  const board = files.get("board.json") ?? null;
  files.delete("board.json");
  return { board, md: files };
}

// ---------- restoring ----------

const find = (list: unknown[], id: string) => list.find((v): v is Raw => isObj(v) && v.id === id);

/**
 * `now` with one item as `old` has it, at its place in the stack. A frame it was in that is gone (or
 * sits in it by now) lets it go, at the same place on the canvas. Null when `old` has no such item, or
 * an arrow's ends are gone; `now` itself when nothing differs.
 */
export function restoreItem(now: RawBoard, old: RawBoard, id: string): RawBoard | null {
  const edge = find(old.edges, id);
  if (edge) {
    if (!find(now.nodes, edge.source as string) || !find(now.nodes, edge.target as string)) return null;
    return { ...now, edges: put(now.edges, old.edges, edge) };
  }
  const node = find(old.nodes, id);
  if (!node) return null;
  const cur = find(now.nodes, id);
  if (cur && same(cur, node)) return now;
  const nodes = put(now.nodes, old.nodes, node);
  // Its old frame may have been put inside it since: then it cannot go back in.
  const inside = (p: unknown, trail: unknown[] = []): boolean => typeof p === "string" && !trail.includes(p) && (p === id || inside(find(now.nodes, p)?.parentId, [...trail, p]));
  const known = (p: string) => find(old.nodes, p);
  if (!inside(node.parentId)) return { ...now, nodes: liftOrphans(nodes, known) };
  const [lifted] = liftOrphans([node], known);
  return { ...now, nodes: nodes.map((v) => (v === node ? lifted : v)) };
}

/** `item` in place of the one with its id, else after the items that were below it. */
function put(list: unknown[], old: unknown[], item: Raw): unknown[] {
  const at = list.findIndex((v) => isObj(v) && v.id === item.id);
  if (at >= 0) return list.map((v, i) => (i === at ? item : v));
  const below = new Set(old.slice(0, old.indexOf(item)).flatMap((v) => (isObj(v) ? [v.id] : [])));
  const after = list.reduce<number>((last, v, i) => (isObj(v) && below.has(v.id) ? i : last), -1);
  return [...list.slice(0, after + 1), item, ...list.slice(after + 1)];
}
