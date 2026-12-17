// Three-way merge of board.json by item id. No imports, so the MCP server can load it too.
//
// base:   the board both sides started from, as the app would write it
// ours:   the board now in the app
// theirs: the board.json on disk, as read (it may hold items and keys the app does not know)
//
// The user's side is always `ours`: when both changed the same thing, `ours` wins.

export type Raw = Record<string, unknown>;
export type RawBoard = Raw & { version: 1; nodes: unknown[]; edges: unknown[] };
export type Conflict = { id: string; unit: string };

export const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep equality that ignores key order and keys set to undefined. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  }
  if (!isObj(a) || !isObj(b)) return false;
  for (const k of Object.keys(a)) if (!same(a[k], b[k])) return false;
  for (const k of Object.keys(b)) if (b[k] !== undefined && a[k] === undefined) return false;
  return true;
}

/** A board.json's text as a board, or null when it is broken. */
export function parseBoard(text: string): RawBoard | null {
  try {
    const b: unknown = JSON.parse(text);
    if (!isObj(b) || b.version !== 1 || !Array.isArray(b.nodes)) return null;
    return { ...b, version: 1, nodes: b.nodes, edges: Array.isArray(b.edges) ? b.edges : [] };
  } catch {
    return null;
  }
}

// ---------- units ----------

/** Keys that only mean something together, so they are taken from one side as a whole. */
const TOP_UNIT: Record<string, string> = {
  position: "place",
  parentId: "place",
  width: "size",
  height: "size",
  source: "ends",
  target: "ends",
  sourceHandle: "ends",
  targetHandle: "ends",
};
const DATA_UNIT: Record<string, string> = { points: "stroke", vw: "stroke", vh: "stroke" };

const unitOfTop = (key: string) => TOP_UNIT[key] ?? key;
const unitOfData = (key: string) => DATA_UNIT[key] ?? `data.${key}`;

/** The parts of an item that change on their own, each with the keys it holds (data keys without "data."). */
export function unitsOf(item: Raw): Map<string, Raw> {
  const out = new Map<string, Raw>();
  const put = (unit: string, key: string, value: unknown) => {
    if (value === undefined) return;
    const u = out.get(unit) ?? {};
    u[key] = value;
    out.set(unit, u);
  };
  for (const [k, v] of Object.entries(item)) {
    if (k === "id") continue;
    if (k === "data" && isObj(v)) for (const [dk, dv] of Object.entries(v)) put(unitOfData(dk), dk, dv);
    else put(unitOfTop(k), k, v);
  }
  return out;
}

// The order the app writes keys in (toFiles), so a change undone gives the same text again.
const NODE_KEYS = ["id", "position", "width", "height", "parentId", "type", "file", "tw", "ar", "thumb", "frame", "live", "whole", "data", "claude"];
const EDGE_KEYS = ["id", "source", "target", "sourceHandle", "targetHandle", "path", "color", "weight", "dash", "claude"];
const DATA_KEYS = ["text", "author", "look", "title", "points", "vw", "vh", "ink", "width", "size", "color"];
const COMMENT_KEYS = ["author", "text", "at", "replies", "resolved"];

function ordered(o: Raw, keys: string[]): Raw {
  const out: Raw = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  for (const k of Object.keys(o)) if (!(k in out) && o[k] !== undefined) out[k] = o[k];
  return out;
}

/** `item` with one unit taken from `from` (its keys, as `unitsOf` gives them), or cleared when null. */
export function withUnit(item: Raw, unit: string, from: Raw | null): Raw {
  const inData = unit === "stroke" || unit.startsWith("data.");
  const unitOf = inData ? unitOfData : unitOfTop;
  const old = inData ? (isObj(item.data) ? item.data : {}) : item;
  const next: Raw = {};
  for (const [k, v] of Object.entries(old)) if (unitOf(k) !== unit || (!inData && k === "id")) next[k] = v;
  Object.assign(next, from);
  if (!inData) return ordered(next, "source" in item || unit === "ends" ? EDGE_KEYS : NODE_KEYS);
  return ordered({ ...item, data: ordered(next, item.type === "comment" ? COMMENT_KEYS : DATA_KEYS) }, NODE_KEYS);
}

// ---------- merge ----------

const idOf = (v: unknown): string | null => (isObj(v) && typeof v.id === "string" && v.id !== "" ? v.id : null);

/** Items by id; the first of a repeated id counts, as on load. */
function byId(list: unknown[]): Map<string, Raw> {
  const out = new Map<string, Raw>();
  for (const v of list) {
    const id = idOf(v);
    if (id !== null && !out.has(id)) out.set(id, v as Raw);
  }
  return out;
}

export const REPLIES = "data.replies";

/**
 * A thread's replies, one by one: new ones of both sides stay, in order of time; one that a side took
 * away stays away. What has no id, or is not known to the app, stays as it is.
 */
export function mergeReplies(base: unknown, ours: unknown, theirs: unknown): unknown[] {
  const list = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
  const [b, o] = [byId(list(base)), byId(list(ours))];
  const out: unknown[] = [];
  const there = new Set<string>();
  for (const raw of list(theirs)) {
    const id = idOf(raw);
    if (id !== null) {
      there.add(id);
      if (b.has(id) && !o.has(id)) continue;
      // Changed on our side: ours.
      if (o.has(id) && !same(o.get(id), b.get(id))) {
        out.push(o.get(id));
        continue;
      }
    }
    out.push(raw);
  }
  const time = (v: unknown) => (isObj(v) && typeof v.at === "string" ? v.at : "");
  for (const [id, r] of o) {
    if (there.has(id) || (b.has(id) && same(b.get(id), r))) continue;
    const i = out.findIndex((x) => time(x) > time(r));
    out.splice(i < 0 ? out.length : i, 0, r);
  }
  return out;
}

/** One item both sides have. `base` is null when both added it. The same `theirs` object when ours adds nothing. */
function mergeItem(id: string, base: Raw | null, ours: Raw, theirs: Raw, conflicts: Conflict[]): Raw {
  const [b, o, t] = [unitsOf(base ?? {}), unitsOf(ours), unitsOf(theirs)];
  let out = theirs;
  for (const unit of new Set([...b.keys(), ...o.keys()])) {
    const [ov, bv, tv] = [o.get(unit), b.get(unit), t.get(unit)];
    if (same(ov, bv) || same(ov, tv)) continue;
    if (unit === REPLIES) {
      const all = mergeReplies(bv?.replies, ov?.replies, tv?.replies);
      if (!same(all, tv?.replies ?? [])) out = withUnit(out, unit, all.length > 0 ? { replies: all } : null);
      continue;
    }
    if (!same(tv, bv)) conflicts.push({ id, unit });
    out = withUnit(out, unit, ov ?? null);
  }
  return out;
}

type Merged = { items: unknown[]; changed: boolean };

function mergeList(base: unknown[], ours: unknown[], theirs: unknown[], conflicts: Conflict[]): Merged {
  const [b, o, t] = [byId(base), byId(ours), byId(theirs)];
  let changed = false;
  const items: unknown[] = [];
  const seen = new Set<string>();
  for (const raw of theirs) {
    const id = idOf(raw);
    // No id, or a repeated one: nothing the app knows about, so it stays as it is.
    if (id === null || seen.has(id)) {
      items.push(raw);
      continue;
    }
    seen.add(id);
    const mine = o.get(id);
    if (mine) {
      const m = mergeItem(id, b.get(id) ?? null, mine, raw as Raw, conflicts);
      if (m !== raw) changed = true;
      items.push(m);
    } else if (b.has(id)) {
      // Deleted in the app. An edit on disk does not bring it back.
      if (!same(raw, b.get(id))) conflicts.push({ id, unit: "removed" });
      changed = true;
    } else items.push(raw);
  }
  // Items only the app has: one brought back by undo returns to its place in the stack, a new one goes on top.
  const back = new Map<string, Raw[]>();
  let waiting: Raw[] = [];
  for (const [id, mine] of o) {
    if (t.has(id)) {
      if (waiting.length) back.set(id, waiting);
      waiting = [];
      continue;
    }
    const was = b.get(id);
    // Gone on disk and untouched here: gone. Edited here: the user's edit keeps it.
    if (was && same(was, mine)) continue;
    if (was) conflicts.push({ id, unit: "removed" });
    waiting.push(mine);
    changed = true;
  }
  const placed = back.size === 0 ? items : items.flatMap((v) => [...(back.get(idOf(v) ?? "") ?? []), v]);
  placed.push(...waiting);
  return reorder(placed, [...b.keys()], [...o.keys()], changed);
}

/** Their order, unless the app reordered the items both had: then the app's, with the rest last. */
function reorder(items: unknown[], base: string[], ours: string[], changed: boolean): Merged {
  const [inBase, inOurs] = [new Set(base), new Set(ours)];
  const before = base.filter((id) => inOurs.has(id));
  const after = ours.filter((id) => inBase.has(id));
  if (same(before, after)) return { items, changed };
  const rank = new Map(ours.map((id, i) => [id, i]));
  const at = (v: unknown) => rank.get(idOf(v) ?? "") ?? Infinity;
  const sorted = items.map((v, i) => ({ v, i })).sort((x, y) => (at(x.v) === at(y.v) ? x.i - y.i : at(x.v) - at(y.v)));
  return { items: sorted.map((x) => x.v), changed: changed || sorted.some((x, i) => x.i !== i) };
}

const xy = (item: Raw | undefined): { x: number; y: number } => {
  const p = isObj(item?.position) ? item.position : {};
  return { x: typeof p.x === "number" ? p.x : 0, y: typeof p.y === "number" ? p.y : 0 };
};

/**
 * Lifts every item whose parent is gone to the nearest ancestor that is left, at the same place on
 * the canvas. `known` finds the parents that went. A parent nobody knows is left as it is.
 */
export function liftOrphans(nodes: unknown[], known: (id: string) => Raw | undefined): unknown[] {
  const here = byId(nodes);
  let hit = false;
  const out = nodes.map((raw) => {
    if (!isObj(raw) || typeof raw.parentId !== "string" || here.has(raw.parentId) || !known(raw.parentId)) return raw;
    hit = true;
    let { x, y } = xy(raw);
    let parent: string | undefined = raw.parentId;
    for (const trail = new Set<string>(); parent !== undefined && !here.has(parent) && !trail.has(parent); ) {
      trail.add(parent);
      const p = known(parent);
      x += xy(p).x;
      y += xy(p).y;
      parent = typeof p?.parentId === "string" ? p.parentId : undefined;
    }
    const keep = parent !== undefined && here.has(parent);
    return withUnit(raw, "place", { position: { x, y }, ...(keep ? { parentId: parent } : {}) });
  });
  return hit ? out : nodes;
}

/** Drops arrows with an end that `known` knew and that is gone now. The same array when none. */
export function dropLooseEdges(edges: unknown[], nodes: unknown[], known: (id: string) => Raw | undefined): unknown[] {
  const here = byId(nodes);
  const loose = (end: unknown) => typeof end === "string" && !here.has(end) && known(end) !== undefined;
  const left = edges.filter((e) => !isObj(e) || (!loose(e.source) && !loose(e.target)));
  return left.length === edges.length ? edges : left;
}

/**
 * Both sides' changes in one board. `changed` is false, and `board` is `theirs` itself, when the app
 * has nothing new for the disk. `conflicts`: what both changed, where the app's value was kept.
 */
export function mergeBoard(base: RawBoard, ours: RawBoard, theirs: RawBoard): { board: RawBoard; changed: boolean; conflicts: Conflict[] } {
  const conflicts: Conflict[] = [];
  const n = mergeList(base.nodes, ours.nodes, theirs.nodes, conflicts);
  const e = mergeList(base.edges, ours.edges, theirs.edges, conflicts);
  const [t, o, b] = [byId(theirs.nodes), byId(ours.nodes), byId(base.nodes)];
  const known = (id: string) => t.get(id) ?? o.get(id) ?? b.get(id);
  const nodes = liftOrphans(n.items, known);
  const edges = dropLooseEdges(e.items, nodes, known);
  const changed = n.changed || e.changed || nodes !== n.items || edges !== e.items;
  return { board: changed ? { ...theirs, nodes, edges } : theirs, changed, conflicts };
}
