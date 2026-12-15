// Steal / Skip pins: the `pins:` block of a card's md. No imports, so the MCP server can load it too.
//
// pins:
//   - {"id":"p-1a2b3c4d","kind":"steal","text":"the overshoot","x":0.42,"y":0.31,"t":2.4}
//
// x, y: the spot as a share of the picture (absent: the whole card). t: the video frame's time in
// seconds. A line the app cannot read, and a pin it has not changed, are written back as they were.

export type PinKind = "steal" | "skip";
export type Pin = { id: string; kind: PinKind; text: string; x?: number; y?: number; t?: number };

const HEADER = /^pins[ \t]*:[ \t]*(\[[ \t]*\])?[ \t]*$/;
const ITEM = /^([ \t]*)-[ \t]+(\{.*\})[ \t]*$/;

export const isPinsHeader = (line: string): boolean => HEADER.test(line);

export function newPinId(taken: readonly { id: string }[]): string {
  for (;;) {
    const id = `p-${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    if (!taken.some((p) => p.id === id)) return id;
  }
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const share = (v: unknown): v is number => isNum(v) && v >= 0 && v <= 1;
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

/** A stable id for a line written by hand without one. */
function hashId(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `h-${(h >>> 0).toString(16).padStart(8, "0")}`;
}

type Line = { line: string; pin: Pin; raw: Record<string, unknown>; indent: string } | { line: string; pin: null };

/** The lines under the header, each with its pin when it is one. Ids are made unique, the same way every time. */
function lines(entry: string[]): Line[] {
  const taken = new Set<string>();
  return entry.slice(1).map((line) => {
    const m = ITEM.exec(line);
    let raw: unknown;
    try {
      raw = m ? JSON.parse(m[2]) : null;
    } catch {
      raw = null;
    }
    if (!m || typeof raw !== "object" || raw === null || Array.isArray(raw)) return { line, pin: null };
    const o = raw as Record<string, unknown>;
    if ((o.kind !== "steal" && o.kind !== "skip") || typeof o.text !== "string") return { line, pin: null };
    const own = typeof o.id === "string" && o.id !== "" ? o.id : hashId(m[2]);
    let id = own;
    for (let n = 2; taken.has(id); n++) id = `${own}~${n}`;
    taken.add(id);
    const pin: Pin = { id, kind: o.kind, text: o.text };
    if (share(o.x) && share(o.y)) Object.assign(pin, { x: o.x, y: o.y });
    if (isNum(o.t) && o.t >= 0) pin.t = o.t;
    return { line, pin, raw: o, indent: m[1] };
  });
}

/** The pins of a `pins:` entry; null when the entry is not a block the app reads. */
export function readPins(entry: string[]): Pin[] | null {
  if (!HEADER.test(entry[0] ?? "")) return null;
  return lines(entry).flatMap((l) => (l.pin ? [l.pin] : []));
}

function pinLine(indent: string, pin: Pin, raw: Record<string, unknown> = {}): string {
  const { id, kind, text, x, y, t, ...other } = raw;
  const out: Record<string, unknown> = { id: pin.id, kind: pin.kind, text: pin.text };
  if (pin.x !== undefined && pin.y !== undefined) Object.assign(out, { x: round(pin.x, 4), y: round(pin.y, 4) });
  if (pin.t !== undefined) out.t = round(pin.t, 6);
  return `${indent}- ${JSON.stringify({ ...out, ...other })}`;
}

const samePin = (a: Pin, b: Pin) => a.kind === b.kind && a.text === b.text && a.x === b.x && a.y === b.y && a.t === b.t;

/**
 * The block with `pins` in it: an unchanged pin keeps its line, a changed one gets a new line in its
 * place, a removed one goes, new ones come last. `entry` null: a new block. Empty when nothing is left.
 */
export function writePins(entry: string[] | null, pins: Pin[]): string[] {
  if (entry === null) return pins.length === 0 ? [] : ["pins:", ...pins.map((p) => pinLine("  ", p))];
  const left = new Map(pins.map((p) => [p.id, p]));
  const read = lines(entry);
  const indent = read.find((l) => l.pin !== null)?.indent ?? "  ";
  let changed = false;
  const out: string[] = [];
  for (const l of read) {
    if (l.pin === null) {
      out.push(l.line);
      continue;
    }
    const now = left.get(l.pin.id);
    left.delete(l.pin.id);
    if (now && samePin(now, l.pin)) out.push(l.line);
    else {
      changed = true;
      if (now) out.push(pinLine(l.indent, now, l.raw));
    }
  }
  for (const p of left.values()) {
    out.push(pinLine(indent, p));
    changed = true;
  }
  if (!changed) return entry;
  return out.length === 0 ? [] : ["pins:", ...out];
}

export function samePins(a: Pin[] | undefined, b: Pin[] | undefined): boolean {
  const [x, y] = [a ?? [], b ?? []];
  return x.length === y.length && x.every((p, i) => p.id === y[i].id && samePin(p, y[i]));
}

/**
 * Three-way merge by id. A pin the app changed, added or removed takes the app's state; the rest
 * follows the disk. A pin the app changed stays though the disk removed it.
 */
export function mergePins(base: Pin[], ours: Pin[], theirs: Pin[]): Pin[] {
  const [b, o] = [new Map(base.map((p) => [p.id, p])), new Map(ours.map((p) => [p.id, p]))];
  const out: Pin[] = [];
  const there = new Set<string>();
  for (const t of theirs) {
    there.add(t.id);
    const was = b.get(t.id);
    const mine = o.get(t.id);
    if (was && !mine) continue;
    out.push(mine && (!was || !samePin(mine, was)) ? mine : t);
  }
  for (const p of ours) {
    const was = b.get(p.id);
    if (!there.has(p.id) && (!was || !samePin(was, p))) out.push(p);
  }
  return out;
}
