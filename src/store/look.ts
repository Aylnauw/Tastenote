// What a card's picture looks like: its main colors and Apple's feature print, kept in
// "<board>/.thumbs/looks.json" and made again when the picture changes. The app and the MCP server
// share this; each runs the helper its own way. Imports only rules.ts.

import { kindOf } from "../ingest/rules";
import { nfc } from "./text";

/** `rev`: the Vision revision that made the print; prints of different revisions cannot be compared. */
export type Look = { colors: [string, number][]; print: string; rev?: number };
type Cached = Look & { stamp: string };
export type Seen = { board: string; file: string; picture: string; look: Look };
/** A card with a picture: `picture` is its file in the board folder, or its preview in ".thumbs". */
export type Pictured = { file: string; picture: string; stamp: string };

export type LookFs = {
  list(rel: string): Promise<{ name: string; isDir: boolean; size: number; mtimeMs: number }[]>;
  readText(rel: string): Promise<string | null>;
  writeText(rel: string, text: string): Promise<void>;
};
/** Looks at these pictures of a board, in order; null for one that cannot be read. */
export type LookRun = (board: string, pictures: string[]) => Promise<(Look | null)[]>;

export const LOOKS = ".thumbs/looks.json";

/** The cards of a board that have a picture, from its board.json and what its folder holds. */
export async function picturedCards(fs: LookFs, board: string): Promise<Pictured[]> {
  const [entries, thumbs, text] = await Promise.all([fs.list(board), fs.list(`${board}/.thumbs`).catch(() => []), fs.readText(`${board}/board.json`)]);
  let nodes: unknown;
  try {
    nodes = (JSON.parse(text ?? "") as { nodes?: unknown }).nodes;
  } catch {
    return [];
  }
  if (!Array.isArray(nodes)) return [];
  const stamped = (list: typeof entries) => new Map(list.filter((e) => !e.isDir).map((e) => [e.name, `${e.size}-${Math.floor(e.mtimeMs)}`]));
  const [files, previews] = [stamped(entries), stamped(thumbs)];
  const out: Pictured[] = [];
  const done = new Set<string>();
  for (const n of nodes as { type?: unknown; file?: unknown }[]) {
    const file = n?.type === "media" && typeof n.file === "string" ? n.file : null;
    if (file === null || done.has(file)) continue;
    done.add(file);
    const kind = file.endsWith(".md") ? "Link" : kindOf(file);
    if (kind === "Audio") continue;
    const own = kind === "Image" ? files.get(file) : undefined;
    const preview = previews.get(`${file}.png`);
    if (own !== undefined) out.push({ file, picture: file, stamp: own });
    // The source is part of the stamp: a replaced video behind a preview that was not made again is a new look.
    else if (preview !== undefined && (file.endsWith(".md") || files.has(file))) out.push({ file, picture: `.thumbs/${file}.png`, stamp: `${preview}+${files.get(file) ?? ""}` });
  }
  return out;
}

const isLook = (v: unknown): v is Cached => {
  const c = v as Partial<Cached> | null;
  return !!c && typeof c.print === "string" && typeof c.stamp === "string" && Array.isArray(c.colors) && c.colors.every((x) => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number");
};

async function cached(fs: LookFs, board: string): Promise<Map<string, Cached>> {
  try {
    const v = JSON.parse((await fs.readText(`${board}/${LOOKS}`)) ?? "") as { version?: unknown; items?: Record<string, unknown> };
    if (v.version !== 1 || !v.items) return new Map();
    return new Map(Object.entries(v.items).filter((e): e is [string, Cached] => isLook(e[1])));
  } catch {
    return new Map();
  }
}

/** How many pictures go to the helper at a time, so that progress shows. */
const AT_ONCE = 20;

/** Boards being looked at now: a second run on the same board waits for the first, then finds its answers cached. */
const running = new Map<string, Promise<unknown>>();
/** The Vision revision each helper runner reported last. */
const revisions = new WeakMap<LookRun, number>();

/** One batch. If the helper fails on it, each picture goes alone: one that cannot be looked at is skipped, but a helper that fails on all is an error. */
async function lookBatch(run: LookRun, board: string, some: Pictured[]): Promise<(Look | null)[]> {
  try {
    return await run(board, some.map((c) => c.picture));
  } catch (e) {
    if (some.length === 1) throw e;
    const alone = await Promise.all(some.map((c) => run(board, [c.picture]).then((r) => r[0] ?? null, () => undefined)));
    if (alone.every((a) => a === undefined)) throw e;
    return alone.map((a) => a ?? null);
  }
}

/** The looks of one board's cards: what is cached is reused, the rest is looked at and remembered. */
export async function boardLooks(fs: LookFs, run: LookRun, board: string, progress: (done: number, of: number) => void = () => {}): Promise<Seen[]> {
  while (running.has(board)) await running.get(board)!.catch(() => {});
  const mine = lookBoard(fs, run, board, progress);
  running.set(board, mine);
  try {
    return await mine;
  } finally {
    if (running.get(board) === mine) running.delete(board);
  }
}

async function lookBoard(fs: LookFs, run: LookRun, board: string, progress: (done: number, of: number) => void): Promise<Seen[]> {
  const cards = await picturedCards(fs, board);
  const old = await cached(fs, board);
  const items = new Map<string, Cached>();
  const current = cards.filter((c) => old.get(c.picture)?.stamp === c.stamp);
  const remember = (c: Pictured, look: Look | null) => {
    if (look) {
      items.set(c.picture, { ...look, stamp: c.stamp });
      if (look.rev !== undefined) revisions.set(run, look.rev);
    }
  };
  // Which Vision revision is current: asked of the helper with one cached picture, unless a run already told.
  if (revisions.get(run) === undefined && current.some((c) => old.get(c.picture)?.rev !== undefined)) {
    const probe = current.find((c) => old.get(c.picture)?.rev !== undefined)!;
    const [got] = await run(board, [probe.picture]).catch(() => [null]);
    if (got?.rev !== undefined) {
      revisions.set(run, got.rev);
      if (old.get(probe.picture)!.rev !== got.rev) items.set(probe.picture, { ...got, stamp: probe.stamp });
    }
  }
  const rev = revisions.get(run);
  for (const c of current) {
    const was = old.get(c.picture)!;
    // A print of another revision, or the one just made by the probe, is not the cached one.
    if (!items.has(c.picture) && (was.rev === undefined || rev === undefined || was.rev === rev)) items.set(c.picture, was);
  }
  const fresh = cards.filter((c) => !items.has(c.picture));
  const save = async () => {
    // A cache: not writing it only means looking again.
    if (fresh.length > 0 || items.size !== old.size || [...items].some(([k, v]) => old.get(k) !== v)) {
      await fs.writeText(`${board}/${LOOKS}`, `${JSON.stringify({ version: 1, items: Object.fromEntries(items) })}\n`).catch(() => {});
    }
  };
  try {
    for (let at = 0; at < fresh.length; at += AT_ONCE) {
      progress(at, fresh.length);
      const some = fresh.slice(at, at + AT_ONCE);
      const got = await lookBatch(run, board, some);
      some.forEach((c, i) => remember(c, got[i] ?? null));
    }
  } catch (e) {
    // What the earlier batches found is kept for the next try.
    await save();
    throw e;
  }
  await save();
  return cards.flatMap((c) => {
    const look = items.get(c.picture);
    return look ? [{ board, file: c.file, picture: c.picture, look: { colors: look.colors, print: look.print, ...(look.rev === undefined ? {} : { rev: look.rev }) } }] : [];
  });
}

// ---------- alike ----------

function vector(print: string): Float32Array {
  const bytes = Uint8Array.from(atob(print), (c) => c.charCodeAt(0));
  return new Float32Array(bytes.buffer, 0, bytes.length >> 2);
}

/** How unlike two pictures are: 0 is the same. Infinity when their prints cannot be compared. */
export function distance(a: string, b: string): number {
  const [x, y] = [vector(a), vector(b)];
  if (x.length !== y.length || x.length === 0) return Infinity;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += (x[i] - y[i]) ** 2;
  return Math.sqrt(sum);
}

/** The others, closest first. */
export function similar(to: Seen, all: Seen[]): (Seen & { distance: number })[] {
  return all
    .filter((s) => !(s.board === to.board && s.file === to.file))
    .map((s) => ({ ...s, distance: distance(to.look.print, s.look.print) }))
    .filter((s) => s.distance < Infinity)
    .sort((a, b) => a.distance - b.distance);
}

// ---------- color ----------

/** The named colors, each with a swatch to show it by and its Korean name. */
export const COLORS = [
  { name: "red", swatch: "#d9413a", ko: ["빨강", "빨간"] },
  { name: "orange", swatch: "#ec8a2f", ko: ["주황"] },
  { name: "yellow", swatch: "#f2cf3b", ko: ["노랑", "노란"] },
  { name: "green", swatch: "#4aa45a", ko: ["초록"] },
  { name: "teal", swatch: "#2fa7a0", ko: ["청록"] },
  { name: "blue", swatch: "#3b72d9", ko: ["파랑", "파란"] },
  { name: "purple", swatch: "#8757c9", ko: ["보라"] },
  { name: "pink", swatch: "#e6739f", ko: ["분홍", "핑크"] },
  { name: "brown", swatch: "#8a5a36", ko: ["갈색"] },
  { name: "black", swatch: "#141414", ko: ["검정", "검은"] },
  { name: "gray", swatch: "#8b8b8b", ko: ["회색"] },
  { name: "white", swatch: "#f2f2f2", ko: ["흰색", "하양"] },
] as const;
export type ColorName = (typeof COLORS)[number]["name"];

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** The name a color goes by, by its hue, lightness and saturation. */
export function nameOf(hex: string): ColorName {
  const [r, g, b] = rgb(hex);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.13 || (l < 0.2 && s < 0.35)) return "black";
  if (l > 0.9 || (l > 0.82 && s < 0.2)) return "white";
  if (s < 0.14 || d < 0.07) return "gray";
  const h = (60 * (max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4) + 360) % 360;
  if (h < 14 || h >= 345) return l > 0.65 ? "pink" : "red";
  if (h < 44) return l < 0.42 ? "brown" : "orange";
  if (h < 68) return l < 0.3 ? "brown" : "yellow";
  if (h < 160) return "green";
  if (h < 196) return "teal";
  if (h < 252) return "blue";
  if (h < 295) return "purple";
  return "pink";
}

function lab(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((v) => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92));
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** A color asked for: one of the names, or a hex value near which colors count. */
export type Wanted = { name: ColorName } | { hex: string };

/** A color's name (English or Korean), "#rrggbb" or "#rgb", else null. */
export function wantedColor(query: string): Wanted | null {
  const q = nfc(query).trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(q)) return { hex: q };
  if (/^#[0-9a-f]{3}$/.test(q)) return { hex: `#${[...q.slice(1)].map((c) => c + c).join("")}` };
  const named = COLORS.find((c) => c.name === (q === "grey" ? "gray" : q) || (c.ko as readonly string[]).some((k) => q === k || q === `${k}색`));
  return named ? { name: named.name } : null;
}

/** The share of a picture that is the wanted color. */
export function colorShare(look: Look, wanted: Wanted): number {
  const near = (hex: string) => {
    if ("name" in wanted) return nameOf(hex) === wanted.name;
    const [a, b] = [lab(hex), lab(wanted.hex)];
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 22;
  };
  return Math.min(1, look.colors.reduce((sum, [hex, share]) => (near(hex) ? sum + share : sum), 0));
}

/** Less of a color than this is not what a picture is found by. */
export const LEAST_SHARE = 0.08;

/** Those that carry the color, most of it first. */
export function byColor(wanted: Wanted, all: Seen[]): (Seen & { share: number })[] {
  return all
    .map((s) => ({ ...s, share: colorShare(s.look, wanted) }))
    .filter((s) => s.share >= LEAST_SHARE)
    .sort((a, b) => b.share - a.share);
}
