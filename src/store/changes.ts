import { dropLooseEdges, isObj, liftOrphans, type Raw, type RawBoard, REPLIES, same, unitsOf, withUnit } from "./merge.js";

// What Claude did to a board, one record per tool call, kept in "<board>/.changes/<id>.json".
// No browser or node imports: the app and the MCP server both load it.

export const CHANGES_DIR = ".changes";
/** Older records are removed once a board has more than this. */
export const KEEP_CHANGES = 100;

/** On an item Claude made (`made`) or changed: the last change that touched it, and when. */
export type ClaudeMark = { made?: true; change: string; at: string };
/**
 * One item of board.json as it was before and after. `index`: its place in the list; null: not there.
 * `abs`: where an item that sat in a frame was on the canvas before (its own place is the frame's), so an
 * undo can put it there when the frame is gone by then. Records from before this have none.
 */
export type ChangeEntry = { kind: "node" | "edge"; id: string; index: number; before: Raw | null; after: Raw | null; abs?: { x: number; y: number } };
const CHANGE_TOOLS = ["add_items", "update_items", "remove_items", "add_comment", "reply_comment", "make_transcript", "save_frame"] as const;
export type ChangeTool = (typeof CHANGE_TOOLS)[number];
/** A file a change made, inside the board, with a sum of its text: an undo takes away only what is still as it was made. */
export type MadeFile = { path: string; sum: string };
export type ChangeRecord = { version: 1; id: string; at: string; tool: ChangeTool; items: ChangeEntry[]; files?: MadeFile[] };
/** An item an undo left alone: changed since by the user, or holding the user's arrow or comment. */
export type Kept = { id: string; why: "edited" | "attached" };

/** "20261213-142530-a1b2c3": when, then a random part. Also the record's file name, so nothing else is accepted. */
export const isChangeId = (v: unknown): v is string => typeof v === "string" && /^\d{8}-\d{6}-[0-9a-f]{6}$/.test(v);

export function readMark(v: unknown): ClaudeMark | undefined {
  if (!isObj(v) || !isChangeId(v.change) || typeof v.at !== "string" || Number.isNaN(Date.parse(v.at))) return undefined;
  return { ...(v.made === true ? { made: true as const } : {}), change: v.change, at: v.at };
}

const isEntry = (v: unknown): v is ChangeEntry =>
  isObj(v) && (v.kind === "node" || v.kind === "edge") && typeof v.id === "string" && typeof v.index === "number" && (v.before === null || isObj(v.before)) && (v.after === null || isObj(v.after));

/** FNV-1a of the text's UTF-16 units. */
export function textSum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length}-${h.toString(16)}`;
}

/** Only a transcript is ever a change's file: nothing else can be named for taking away. */
const isMadeFile = (v: unknown): v is MadeFile => isObj(v) && typeof v.path === "string" && /^Transcripts\/[^/\\]+\.md$/.test(v.path) && !v.path.startsWith("Transcripts/.") && typeof v.sum === "string";

/** A record file's text, or null when it is not one. */
export function parseChange(text: string): ChangeRecord | null {
  try {
    const v: unknown = JSON.parse(text);
    if (!isObj(v) || v.version !== 1 || !isChangeId(v.id) || typeof v.at !== "string" || Number.isNaN(Date.parse(v.at))) return null;
    if (!(CHANGE_TOOLS as readonly unknown[]).includes(v.tool)) return null;
    if (!Array.isArray(v.items) || !v.items.every(isEntry)) return null;
    if (v.files !== undefined && (!Array.isArray(v.files) || !v.files.every(isMadeFile))) return null;
    return v as ChangeRecord;
  } catch {
    return null;
  }
}

/** Newest first. Ids only hold seconds, so the time decides. */
export const newestFirst = (a: ChangeRecord, b: ChangeRecord): number => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1);

/** The change from `before` to `after` as a record's entries; items untouched are left out. */
export function entriesOf(before: RawBoard, after: RawBoard): ChangeEntry[] {
  const out: ChangeEntry[] = [];
  for (const [kind, a, b] of [["node", before.nodes, after.nodes], ["edge", before.edges, after.edges]] as const) {
    const [was, now] = [index(a), index(b)];
    for (const [id, x] of was) {
      const y = now.get(id);
      if (!y) {
        const abs = kind === "node" ? absoluteIn(was, x.item) : undefined;
        out.push({ kind, id, index: x.at, before: x.item, after: null, ...(abs ? { abs } : {}) });
      }
      else if (!same(x.item, y.item)) out.push({ kind, id, index: x.at, before: x.item, after: y.item });
    }
    for (const [id, y] of now) if (!was.has(id)) out.push({ kind, id, index: y.at, before: null, after: y.item });
  }
  return out;
}

/** Where `item`, which sits in a frame, is on the canvas, given the items as they were; undefined for one in no frame or in a frame nobody knows. */
function absoluteIn(items: Map<string, { item: Raw; at: number }>, item: Raw): { x: number; y: number } | undefined {
  if (typeof item.parentId !== "string") return undefined;
  const at = (v: Raw) => (isObj(v.position) && typeof v.position.x === "number" && typeof v.position.y === "number" ? { x: v.position.x, y: v.position.y } : { x: 0, y: 0 });
  let { x, y } = at(item);
  const trail = new Set<string>([String(item.id)]);
  for (let p: unknown = item.parentId; typeof p === "string"; ) {
    const parent = items.get(p)?.item;
    if (!parent || trail.has(p)) return undefined;
    trail.add(p);
    x += at(parent).x;
    y += at(parent).y;
    p = parent.parentId;
  }
  return { x, y };
}

function index(list: unknown[]): Map<string, { item: Raw; at: number }> {
  const out = new Map<string, { item: Raw; at: number }>();
  list.forEach((v, at) => {
    if (isObj(v) && typeof v.id === "string" && !out.has(v.id)) out.set(v.id, { item: v, at });
  });
  return out;
}

/** Units that are no words or drawing of anyone: where it sits, how big it is (the app fits pictures), the mark itself. */
const LAYOUT = new Set(["place", "size", "tw", "ar", "ends", "claude"]);

/** What `later` changes made of one unit of an item; the record's own value first. */
function claudeValues(rec: ChangeRecord, later: ChangeRecord[], e: ChangeEntry, unit: string): unknown[] {
  const out: unknown[] = [e.after ? unitsOf(e.after).get(unit) : undefined];
  for (const r of later) {
    if (r.id === rec.id || newestFirst(r, rec) > 0) continue;
    for (const x of r.items) {
      if (x.id !== e.id || x.kind !== e.kind || !x.before || !x.after) continue;
      const [b, a] = [unitsOf(x.before).get(unit), unitsOf(x.after).get(unit)];
      if (!same(a, b)) out.push(a);
    }
  }
  return out;
}

/** Whether the words (or drawing) of `now` are still the ones Claude left, not the user's. */
function untouched(rec: ChangeRecord, all: ChangeRecord[], e: ChangeEntry, now: Raw): boolean {
  const [a, n] = [unitsOf(e.after!), unitsOf(now)];
  return [...new Set([...a.keys(), ...n.keys()])].every((u) => LAYOUT.has(u) || claudeValues(rec, all, e, u).some((v) => same(v, n.get(u))));
}

/** Whether the user wrote (or drew) in an item Claude made. Yes, too, when the record of its making is gone and nobody can tell. */
export function changedByUser(item: Raw, all: ChangeRecord[]): boolean {
  for (const rec of all) {
    const e = rec.items.find((x) => x.id === item.id && x.before === null && x.after);
    if (e) return !untouched(rec, all, e, item);
  }
  return true;
}

const isClaudes = (v: Raw) => isObj(v.claude) && v.claude.made === true;

/** A thread of Claude's that the user has not touched. */
function claudeAlone(x: Raw): boolean {
  const d = isObj(x.data) ? x.data : {};
  return isClaudes(x) && d.resolved !== true && (Array.isArray(d.replies) ? d.replies : []).every((r) => isObj(r) && r.author === d.author);
}

/** The replies of `now` without those this change added and nobody changed since. */
function withoutAdded(before: Raw | undefined, after: Raw | undefined, now: Raw | undefined): Raw | null {
  const list = (u: Raw | undefined) => (Array.isArray(u?.replies) ? (u.replies as unknown[]) : []);
  const was = list(before);
  const added = list(after).filter((r) => isObj(r) && !was.some((w) => isObj(w) && w.id === r.id));
  const left = list(now).filter((r) => !added.some((a) => same(a, r)));
  return left.length > 0 ? { replies: left } : null;
}

/** Whether something of the user's hangs on this node: their arrow, or a comment pinned to it. */
export function userHangsOn(board: RawBoard, node: Raw): boolean {
  const arrow = board.edges.some((x) => isObj(x) && !isClaudes(x) && (x.source === node.id || x.target === node.id));
  const pinned = node.type !== "frame" && board.nodes.some((x) => isObj(x) && x.type === "comment" && x.parentId === node.id && !claudeAlone(x));
  return arrow || pinned;
}

/**
 * `board` with the change taken back. What the user changed since stays as it is, and so does an item
 * of Claude's that holds the user's arrow or comment; both are named in `kept`. The user's items in a
 * frame that goes stay where they are on the canvas. `all`: the board's records, to tell a later
 * change of Claude's from one of the user's. `judged`: cards with a pin, verdict, reason or note, which are
 * in their md and not in board.json. `changed` is false when nothing of it is left to undo.
 */
export function revertChange(board: RawBoard, rec: ChangeRecord, all: ChangeRecord[] = [], judged: ReadonlySet<string> = new Set()): { board: RawBoard; changed: boolean; kept: Kept[] } {
  const kept: Kept[] = [];
  const lists = { node: [...board.nodes], edge: [...board.edges] };
  const at = (kind: "node" | "edge", id: string) => lists[kind].findIndex((v) => isObj(v) && v.id === id);
  let changed = false;

  // What Claude added first: where the user's items go depends on whether its frame stays.
  for (const e of rec.items) {
    if (e.after === null || e.before !== null) continue;
    const i = at(e.kind, e.id);
    if (i < 0) continue;
    const now = lists[e.kind][i] as Raw;
    if (judged.has(e.id) || !untouched(rec, all, e, now)) kept.push({ id: e.id, why: "edited" });
    else if (e.kind === "node" && userHangsOn(board, now)) kept.push({ id: e.id, why: "attached" });
    else {
      lists[e.kind].splice(i, 1);
      changed = true;
    }
  }
  /** The frame this change made and put the item in, when the user has moved it since: the old place would pull the item away. */
  const movedFrame = (e: ChangeEntry): string | null => {
    const made = rec.items.find((x) => x.kind === "node" && x.id === e.after!.parentId && x.before === null && x.after);
    const now = made && board.nodes.find((v): v is Raw => isObj(v) && v.id === made.id);
    return now && !same(unitsOf(now).get("place"), unitsOf(made.after!).get("place")) ? made.id : null;
  };
  for (const e of rec.items) {
    if (e.after === null || e.before === null) continue;
    const i = at(e.kind, e.id);
    if (i < 0) continue;
    const now = lists[e.kind][i] as Raw;
    const [b, a, n] = [unitsOf(e.before), unitsOf(e.after), unitsOf(now)];
    let out = now;
    let mine = false;
    for (const u of new Set([...b.keys(), ...a.keys()])) {
      if (u === "claude" || same(b.get(u), a.get(u)) || same(n.get(u), b.get(u))) continue;
      if (u === REPLIES) {
        const left = withoutAdded(b.get(u), a.get(u), n.get(u));
        if (!same(left ?? undefined, n.get(u))) out = withUnit(out, u, left);
        continue;
      }
      const frame = u === "place" && same(n.get(u), a.get(u)) ? movedFrame(e) : null;
      if (frame !== null) {
        // Gone: the item is lifted out below, where it is on the canvas. Still there: it stays in it.
        if (at("node", frame) >= 0) mine = true;
        continue;
      }
      const lost = u === "place" && typeof e.before.parentId === "string" && at("node", e.before.parentId) < 0 && !rec.items.some((x) => x.id === e.before!.parentId && x.before);
      if (lost || !claudeValues(rec, all, e, u).some((v) => same(v, n.get(u)))) mine = true;
      else out = withUnit(out, u, b.get(u) ?? null);
    }
    if (mine) kept.push({ id: e.id, why: "edited" });
    // Nothing of this change is left on it: the mark goes back too.
    else if (same(n.get("claude"), a.get("claude")) && !same(a.get("claude"), b.get("claude"))) out = withUnit(out, "claude", b.get("claude") ?? null);
    if (out !== now) {
      lists[e.kind][i] = out;
      changed = true;
    }
  }
  // Removed items return to their place in the stack, lowest first; arrows after the items they join.
  const order = (e: ChangeEntry) => (e.kind === "node" ? 0 : 1);
  for (const e of [...rec.items].sort((x, y) => order(x) - order(y) || x.index - y.index)) {
    if (e.before === null || e.after !== null || at(e.kind, e.id) >= 0) continue;
    if (e.kind === "edge" && (at("node", e.before.source as string) < 0 || at("node", e.before.target as string) < 0)) continue;
    // Its frame is gone (the user deleted it since, and this change did not take it): it returns at its place on the canvas.
    const parent = e.before.parentId;
    const orphan = e.kind === "node" && e.abs && typeof parent === "string" && at("node", parent) < 0 && !rec.items.some((x) => x.id === parent && x.before && x.after === null);
    lists[e.kind].splice(Math.min(e.index, lists[e.kind].length), 0, orphan ? withUnit(e.before, "place", { position: e.abs }) : e.before);
    changed = true;
  }
  if (!changed) return { board, changed, kept };

  const known = (id: string) => [...board.nodes, ...rec.items.flatMap((e) => (e.kind === "node" ? [e.before ?? e.after] : []))].find((v): v is Raw => isObj(v) && v.id === id);
  const nodes = liftOrphans(lists.node, known);
  return { board: { ...board, nodes, edges: dropLooseEdges(lists.edge, nodes, known) }, changed, kept };
}

// ---------- words ----------

const NOUNS: Record<string, [string, string]> = {
  note: ["note", "notes"],
  text: ["text", "texts"],
  shape: ["shape", "shapes"],
  emoji: ["emoji", "emoji"],
  frame: ["frame", "frames"],
  link: ["link", "links"],
  file: ["file", "files"],
  arrow: ["arrow", "arrows"],
  comment: ["comment", "comments"],
  drawing: ["drawing", "drawings"],
  card: ["card", "cards"],
  page: ["page card", "page cards"],
  item: ["item", "items"],
};
function nounOf(kind: "node" | "edge", item: Raw): string {
  if (kind === "edge") return "arrow";
  if (item.type === "memo") return isObj(item.data) && typeof item.data.look === "string" ? item.data.look : "note";
  if (item.type === "media") return typeof item.file === "string" && item.file.endsWith(".md") ? "link" : "file";
  return item.type === "frame" || item.type === "comment" || item.type === "page" ? item.type : item.type === "ink" ? "drawing" : "item";
}

/** "5 notes", "1 note and 2 files", "9 items"; "" for none. */
export function sayItems(items: { kind: "node" | "edge"; item: Raw }[]): string {
  const count = new Map<string, number>();
  for (const { kind, item } of items) {
    const noun = nounOf(kind, item);
    count.set(noun, (count.get(noun) ?? 0) + 1);
  }
  const say = (noun: string, n: number) => `${n} ${(NOUNS[noun] ?? NOUNS.item)[n === 1 ? 0 : 1]}`;
  return count.size <= 2 ? [...count].map(([k, n]) => say(k, n)).join(" and ") : say("item", items.length);
}

/** "Claude added 5 notes", "Claude replied to a comment", "Claude changed 1 note and 2 files", "Claude removed 9 items". */
export function changeTitle(rec: ChangeRecord): string {
  if (rec.tool === "add_comment") return "Claude added a comment";
  if (rec.tool === "reply_comment") return "Claude replied to a comment";
  if (rec.tool === "make_transcript") return "Claude made a transcript";
  if (rec.tool === "save_frame") return "Claude saved a frame";
  const own = rec.items.filter((e) => (rec.tool === "add_items" ? e.before === null : rec.tool === "remove_items" ? e.after === null : true));
  const what = sayItems(own.map((e) => ({ kind: e.kind, item: (e.after ?? e.before)! })));
  return `Claude ${rec.tool === "add_items" ? "added" : rec.tool === "remove_items" ? "removed" : "changed"} ${what || "0 items"}`;
}

const PARTS: Record<string, string> = {
  place: "place", size: "size", tw: "size", ar: "size", ends: "ends", live: "page", whole: "page",
  "data.text": "text", "data.title": "title", "data.color": "color", "data.ink": "color", "data.size": "text size", "data.width": "line",
};

/** What the change did to one of its items: "Added this with 3 other items", "Changed the text and color". `was`: the words it replaced. */
export function itemChange(rec: ChangeRecord, id: string): { text: string; was?: string } | null {
  const e = rec.items.find((x) => x.id === id);
  if (!e?.after) return null;
  if (!e.before) {
    const others = rec.items.length - 1;
    return { text: others === 0 ? "Added this" : `Added this with ${others === 1 ? "1 other item" : `${others} other items`}` };
  }
  if (rec.tool === "reply_comment") return { text: "Replied" };
  const [b, a] = [unitsOf(e.before), unitsOf(e.after)];
  const parts = [...new Set([...b.keys(), ...a.keys()].filter((u) => u !== "claude" && !same(a.get(u), b.get(u))).map((u) => PARTS[u] ?? "content"))];
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "content");
  const words = (v: Raw) => (isObj(v.data) ? (v.data.text ?? v.data.title) : undefined);
  const was = parts.includes("text") || parts.includes("title") ? words(e.before) : undefined;
  return { text: `Changed the ${list}`, ...(typeof was === "string" && was.trim() ? { was } : {}) };
}

/** What an undo could not take back; null when it took back everything. */
export function keptText(changed: boolean, kept: Kept[]): string | null {
  if (kept.length === 0) return changed ? null : "Nothing left to undo";
  const n = kept.length === 1 ? "1 item" : `${kept.length} items`;
  const why = kept.every((k) => k.why === "edited") ? "you changed" : kept.every((k) => k.why === "attached") ? "your arrow or comment is on" : "you built on";
  return changed ? `Undone, but ${n} ${why} stayed` : `Not undone: ${n} ${why} stayed`;
}
