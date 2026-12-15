/**
 * Undo history for the board. A snapshot is taken of what a save would write (`key`), so selection,
 * measuring and other screen-only changes never make a step. Changes that follow each other within
 * `MERGE_MS` (typing in a memo, a resize) become one step.
 *
 * `merge` names what kind of change this was (one item's text, one item's position…). Only quick changes of the
 * same kind merge into one step; anything else (a delete, a colour after typing) is a step of its own.
 */
export type Snap<T> = { value: T; key: string; merge?: string; passive?: boolean };
export type History<T> = { past: Snap<T>[]; cur: Snap<T> | null; future: Snap<T>[]; at: number };

export const MERGE_MS = 400;
export const LIMIT = 200;

export const emptyHistory = <T,>(): History<T> => ({ past: [], cur: null, future: [], at: 0 });

/** Takes in the board as it is now. A new key starts a step (or joins the last one when it came within MERGE_MS). */
export function record<T>(h: History<T>, snap: Snap<T>, now: number): History<T> {
  if (!h.cur) return { ...h, cur: snap };
  if (snap.key === h.cur.key) return { ...h, cur: snap };
  // A change the app made by itself (a new card taking its picture's shape) updates the step it belongs to:
  // no step of its own, and the redo stays.
  if (snap.passive) return { ...h, cur: snap };
  const sameKind = snap.merge !== undefined && snap.merge === h.cur.merge;
  if (sameKind && h.past.length > 0 && h.future.length === 0 && now - h.at < MERGE_MS) return { ...h, cur: snap, at: now };
  const past = [...h.past, h.cur];
  if (past.length > LIMIT) past.shift();
  return { past, cur: snap, future: [], at: now };
}

/**
 * A change made outside the app. `each` goes into every snapshot, so no step takes it back; `step`
 * becomes a step of its own, on top of the last one recorded (a drag still going on comes after it).
 */
export function takeOutside<T>(h: History<T>, each: ((v: T) => T) | null, step: ((v: T) => T) | null, keyOf: (v: T) => string, now: number): History<T> {
  const snap = (s: Snap<T>): Snap<T> => {
    const value = each ? each(s.value) : s.value;
    return value === s.value ? s : { ...s, value, key: keyOf(value) };
  };
  const out = each ? { ...h, past: h.past.map(snap), cur: h.cur && snap(h.cur), future: h.future.map(snap) } : h;
  if (!step || !out.cur) return out;
  const value = step(out.cur.value);
  return value === out.cur.value ? out : record(out, { value, key: keyOf(value) }, now);
}

/** Steps back; null when there is nothing to undo. The returned `apply` is what the board should show. */
export function undo<T>(h: History<T>): { history: History<T>; apply: T } | null {
  if (!h.cur || h.past.length === 0) return null;
  const prev = h.past[h.past.length - 1];
  return { history: { past: h.past.slice(0, -1), cur: prev, future: [h.cur, ...h.future], at: 0 }, apply: prev.value };
}

export function redo<T>(h: History<T>): { history: History<T>; apply: T } | null {
  if (!h.cur || h.future.length === 0) return null;
  const [next, ...rest] = h.future;
  return { history: { past: [...h.past, h.cur], cur: next, future: rest, at: 0 }, apply: next.value };
}

/** Cmd+Z / Cmd+Shift+Z (and Ctrl on other systems, Cmd+Y as redo). */
export function historyKey(e: { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }): "undo" | "redo" | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  const z = e.code === "KeyZ" || e.key.toLowerCase() === "z";
  if (z) return e.shiftKey ? "redo" : "undo";
  if ((e.code === "KeyY" || e.key.toLowerCase() === "y") && !e.shiftKey) return "redo";
  return null;
}

type Item = { id: string; position?: unknown; width?: unknown; height?: unknown; data?: Record<string, unknown> };
/** The kind of change from `prev` to `next`: one item, one set of fields; undefined when items were added or removed or several changed. */
export function changeKind(prev: readonly Item[], next: readonly Item[]): string | undefined {
  if (prev.length !== next.length) return undefined;
  const before = new Map(prev.map((n) => [n.id, n]));
  let kind: string | undefined;
  for (const n of next) {
    const p = before.get(n.id);
    if (!p) return undefined;
    if (p === n) continue;
    const fields: string[] = [];
    if (JSON.stringify(p.position) !== JSON.stringify(n.position)) fields.push("position");
    if (p.width !== n.width || p.height !== n.height) fields.push("size");
    const keys = new Set([...Object.keys(p.data ?? {}), ...Object.keys(n.data ?? {})]);
    for (const k of keys) if (JSON.stringify(p.data?.[k]) !== JSON.stringify(n.data?.[k])) fields.push(`data.${k}`);
    if (fields.length === 0) continue;
    // Each pin added, moved or removed is a step of its own.
    if (fields.includes("data.pins")) return undefined;
    if (kind !== undefined) return undefined;
    kind = `${n.id}:${fields.sort().join(",")}`;
  }
  return kind;
}

type Shown = { id: string; selected?: boolean };
/**
 * What the user sees of a step from `now` to `next`. `selected`: what the step brought back, else what it changed
 * (a pin, a move, a colour), else what was selected and still exists; never an item the step did not touch while
 * there is one that it did (a quick Backspace would delete it). `changed` is the first item it added or changed;
 * without one, `gone` is the first it took away. `keyOf` is what a save would write of an item, so measuring and a
 * reload from disk never count as a change.
 */
export function stepResult<T extends Shown>(now: readonly T[], next: readonly T[], keyOf: (item: T) => string): { selected: Set<string>; changed?: T; gone?: T } {
  const before = new Map(now.map((n) => [n.id, n]));
  const after = new Set(next.map((n) => n.id));
  const back = next.filter((n) => !before.has(n.id));
  const touched = next.filter((n) => {
    const was = before.get(n.id);
    return was !== undefined && keyOf(was) !== keyOf(n);
  });
  const stillThere = now.filter((n) => n.selected && after.has(n.id));
  const picked = back.length > 0 ? back : touched.length > 0 ? touched : stillThere;
  const moved = new Set([...back, ...touched]);
  const changed = next.find((n) => moved.has(n));
  return { selected: new Set(picked.map((n) => n.id)), changed, gone: changed ? undefined : now.find((n) => !after.has(n.id)) };
}
