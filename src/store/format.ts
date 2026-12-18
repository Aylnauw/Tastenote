import type { Edge } from "@xyflow/react";
import { frameZ, sortParentsFirst } from "../board/model/frames";
import { newId } from "../board/model/ids";
import { AUDIO_AR, AUDIO_TW, kindOf } from "../ingest/rules";
import { FRONT_KEYS, knownKeyOf, parseMd, stringifyMd, titleLine, type Front } from "./md";
import { type ClaudeMark, readMark } from "./changes";
import { isObj } from "./merge";
import { mergePins, samePins } from "./pins";
import { type ArrowStyle, type BoardNode, type CommentData, type Reply, type FrameData, type InboxItem, type InkData, type ItemStyle, type MediaData, MEMO_COLORS, type MemoColor, type MemoData, styleKeysOf } from "../board/types";
import { readArrowStyle } from "../board/model/arrowStyle";
import { readStyle } from "../board/model/edit";
import { type Hex, isHex } from "../board/model/color";
import { accessOf } from "./wiki";
import { savedFor } from "./savedFiles";

export { parseMd, stringifyMd, type Front };

// On disk a board folder holds each original, "<original>.md" (kind, verdict, reason, source,
// added, pins + free notes) and board.json (layout, memos, comments, frames, edges).

type Pos = { x: number; y: number };
type FileMemoData = { text: string; author: string; look?: "text" | "shape" | "emoji"; color?: Exclude<MemoColor, "blue"> | Hex } & ItemStyle;
/** `locked`: cannot be moved, resized or deleted by a press (1.1.5); on screen the node is not draggable nor deletable. */
type FileBase = { id: string; position: Pos; width?: number; height?: number; parentId?: string; locked?: true; claude?: ClaudeMark };
export type FileMedia = FileBase & {
  type: "media";
  file: string;
  thumb?: string;
  tw: number;
  ar: number;
  frame?: string;
  live?: true;
  whole?: true;
  /** Shown mirrored, or in black and white (1.1.5). */
  flip?: true;
  gray?: true;
};
export type FileNode =
  | FileMedia
  | (FileBase & { type: "memo"; data: FileMemoData })
  | (FileBase & { type: "comment"; data: { author: string; text: string; at?: string; replies?: Reply[]; resolved?: true } })
  | (FileBase & { type: "frame"; data: { title: string } })
  | (FileBase & { type: "page"; data: { page: string } })
  | (FileBase & { type: "ink"; data: { points: number[]; vw: number; vh: number } & Pick<ItemStyle, "ink" | "width"> });
export type FileEdge = { id: string; source: string; target: string; sourceHandle: string | null; targetHandle: string | null; claude?: ClaudeMark } & ArrowStyle;
export type BoardFile = { version: 1; nodes: FileNode[]; edges: FileEdge[] };

const COMMENT_Z = 1000;
const GRID_COLS = 4;
const GRID_W = 320;
const GRID_H = 300;
const GRID_TW = 200;
export const INBOX_TW = 96;
const DEFAULT_AR = 3 / 4;
/** M2 inbox thumbnail: 96×128 (ar is height / width). */
export const INBOX_AR = 4 / 3;

/** md file for a card: a link's file already is its md; others are "<original>.md". */
export function mdName(m: { kind: string; file: string }): string {
  // Never hand back the original itself: a "Link" whose file is not an md still gets its own md.
  return m.kind === "Link" && m.file.endsWith(".md") ? m.file : `${m.file}.md`;
}

/** md names in `next` whose text differs from what was last read or written. */
export function planWrites(next: Map<string, string>, known: Map<string, string>): string[] {
  return [...next.keys()].filter((k) => known.get(k) !== next.get(k));
}

/**
 * Three-way merge of a card's md at save time. `base`: the text the app last read or wrote for it
 * (undefined for a card it never synced), `ours`: the card's text now, `theirs`: the md on disk now.
 * A known key or the body the app changed since `base` takes the app's value (also when disk changed
 * it too); every other key, every unknown line and an unchanged body come from disk. Null when the
 * result would hold nothing new for disk, so the file is left byte for byte.
 */
export function mergeMd(base: string | undefined, ours: string, theirs: string): string | null {
  const b = base === undefined ? { front: {} as Front, body: "" } : parseMd(base);
  const o = parseMd(ours);
  const t = parseMd(theirs);
  const front: Front = { ...t.front };
  let changed = false;
  for (const k of FRONT_KEYS) {
    const v = o.front[k] ?? "";
    if (v === (b.front[k] ?? "") || v === (t.front[k] ?? "")) continue;
    changed = true;
    if (v) (front as Record<string, string>)[k] = v;
    else delete front[k];
  }
  const pins = mergePins(b.front.pins ?? [], o.front.pins ?? [], t.front.pins ?? []);
  if (!samePins(pins, t.front.pins)) {
    changed = true;
    front.pins = pins;
  }
  // A page's title is added once and never edited: ours goes in where the disk has none.
  const title = titleLine(o.front.extra);
  if (title && !titleLine(b.front.extra) && !titleLine(t.front.extra)) {
    changed = true;
    front.extra = [...(t.front.extra ?? []), title];
  }
  let body = t.body;
  if (o.body !== b.body && o.body !== t.body) {
    changed = true;
    body = o.body;
  }
  return changed ? stringifyMd(front, body) : null;
}

// ---------- save ----------

/** `md`: each card's md as the app would write it; `read`: the md text that card was loaded from, if any. */
export function toFiles(nodes: BoardNode[], edges: Edge[]): { board: BoardFile; md: Map<string, string>; read: Map<string, string> } {
  const md = new Map<string, string>();
  const read = new Map<string, string>();
  /** The md names a card has changed (the first such card's text is the one kept). */
  const changedMds = new Set<string>();
  const out: FileNode[] = [];
  // A card whose file is still being copied is not saved, nor is any connector touching it.
  const copying = new Set<string>();
  for (const n of nodes) if (n.type === "media" && n.data.copying) copying.add(n.id);
  for (const n of nodes) {
    if (copying.has(n.id)) continue;
    const base: FileBase = { id: n.id, position: { x: n.position.x, y: n.position.y } };
    if (n.width !== undefined) base.width = n.width;
    if (n.height !== undefined) base.height = n.height;
    if (n.parentId) base.parentId = n.parentId;
    if (n.draggable === false) base.locked = true;
    switch (n.type) {
      case "media": {
        const d = n.data;
        const f: FileMedia = { ...base, type: "media", file: d.file, tw: d.tw, ar: d.ar };
        if (d.thumb) f.thumb = d.thumb;
        if (d.frame) f.frame = d.frame;
        if (d.live) f.live = true;
        if (d.live && d.whole) f.whole = true;
        if (d.flip) f.flip = true;
        if (d.gray) f.gray = true;
        out.push(f);
        const name = mdName(d);
        // Two cards on one original share its md: the first card that changed it since it was read speaks for it, else the first.
        const text = mediaMd(d);
        const changed = d.mdText === undefined || text !== d.mdText;
        if (!md.has(name) || (changed && !changedMds.has(name))) {
          md.set(name, text);
          if (d.mdText !== undefined) read.set(name, d.mdText);
          else read.delete(name);
          if (changed) changedMds.add(name);
        }
        break;
      }
      case "memo":
      {
        const d = n.data;
        const data: FileMemoData = { text: d.text, author: d.author };
        if (d.look) data.look = d.look;
        else if (d.color) data.color = d.color;
        Object.assign(data, readStyle(d, styleKeysOf(d.look)));
        out.push({ ...base, type: "memo", data });
      }
        break;
      case "comment":
        out.push({
          ...base,
          type: "comment",
          data: {
            author: n.data.author,
            text: n.data.text,
            ...(n.data.at ? { at: n.data.at } : {}),
            ...(n.data.replies?.length ? { replies: n.data.replies } : {}),
            ...(n.data.resolved ? { resolved: true as const } : {}),
          },
        });
        break;
      case "frame":
        out.push({ ...base, type: "frame", data: { title: n.data.title } });
        break;
      case "page":
        out.push({ ...base, type: "page", data: { page: n.data.page } });
        break;
      case "ink":
        out.push({ ...base, type: "ink", data: { points: n.data.points, vw: n.data.vw, vh: n.data.vh, ...readStyle(n.data, ["ink", "width"]) } });
        break;
    }
    if (n.data.claude) out[out.length - 1].claude = n.data.claude;
  }
  const fileEdges: FileEdge[] = edges
    .filter((e) => !copying.has(e.source) && !copying.has(e.target))
    .map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
      ...readArrowStyle(e.data),
      ...(e.data?.claude ? { claude: e.data.claude as ClaudeMark } : {}),
    }));
  return { board: { version: 1, nodes: out, edges: fileEdges }, md, read };
}

/**
 * A card's md: the text it was read from while the app has not changed any md value (so hand
 * formatting survives), else the canonical form with the read file's unknown lines kept.
 */
export function mediaMd(d: MediaData): string {
  const read = d.mdText === undefined ? undefined : parseMd(d.mdText);
  const note = d.note ?? "";
  if (read && d.mdText !== undefined) {
    const f = read.front;
    const same =
      (f.kind === undefined || f.kind === d.kind) &&
      (f.verdict ?? null) === d.verdict &&
      (f.reason ?? "") === (d.reason ?? "") &&
      (f.source ?? "") === (d.source ?? "") &&
      (f.added ?? "") === (d.added ?? "") &&
      samePins(f.pins, d.pins) &&
      read.body === note;
    if (same) return d.mdText;
  }
  const front: Front = { kind: d.kind, verdict: d.verdict ?? undefined, reason: d.reason, source: d.source, added: d.added, pins: d.pins ?? [] };
  const extra = read?.front.extra;
  if (extra) {
    front.extra = extra;
    // The app never edits kind: a hand-written kind it could not read stays instead of a guess.
    if (read.front.kind === undefined && extra.some((l) => knownKeyOf(l) === "kind")) delete front.kind;
  }
  return stringifyMd(front, note);
}

// ---------- load ----------

/** `sizes`: file name to bytes, from the folder listing. */
type LoadInput = { board: unknown; md: Map<string, string>; files: Set<string>; sizes?: Map<string, number>; thumbs?: Set<string>; saved?: Set<string>; fileUrl: (name: string) => string };
type Loaded = { nodes: BoardNode[]; edges: Edge[]; inbox: InboxItem[]; known: Map<string, string>; broken: boolean };

export function fromFiles({ board, md, files, sizes = new Map(), thumbs = new Set(), saved = new Set(), fileUrl }: LoadInput): Loaded {
  const known = new Map(md);
  const parsed = readBoard(board);
  const card = (file: string, thumb?: string) => {
    const d = mediaData(file, md, files, sizes, fileUrl, thumb, thumbs);
    const kept = d.kind === "Link" ? savedFor(saved, file) : undefined;
    return kept ? { ...d, saved: kept } : d;
  };
  if (parsed === "broken") {
    return { nodes: gridBoard(files, card), edges: [], inbox: [], known, broken: true };
  }

  const seen = new Set<string>();
  let nodes: BoardNode[] = [];
  for (const raw of parsed.nodes) {
    const n = readNode(raw, card);
    if (n && !seen.has(n.id)) {
      const mark = readMark((raw as Record<string, unknown>).claude);
      if (mark) n.data.claude = mark;
      seen.add(n.id);
      nodes.push(n);
    }
  }
  nodes = dropBadParents(nodes);
  nodes = sortParentsFirst(nodes).map((n) => {
    if (n.type === "frame") return { ...n, zIndex: frameZ(nodes, n.id) };
    if (n.type === "comment") return { ...n, zIndex: COMMENT_Z };
    return n;
  });

  const edges: Edge[] = [];
  const edgeIds = new Set<string>();
  for (const raw of parsed.edges) {
    const e = readEdge(raw);
    if (!e || edgeIds.has(e.id) || !seen.has(e.source) || !seen.has(e.target)) continue;
    edgeIds.add(e.id);
    edges.push(e);
  }

  const used = usedFiles(nodes);
  const inbox = looseInbox(files, fileUrl, thumbs).filter((i) => !used.has(i.file));

  return { nodes, edges, inbox, known, broken: false };
}

/** The files the cards stand on: original, md and a link's picture. */
export function usedFiles(nodes: BoardNode[]): Set<string> {
  const used = new Set<string>();
  for (const n of nodes) {
    if (n.type !== "media") continue;
    used.add(n.data.file);
    used.add(mdName(n.data));
    if (n.data.thumb) used.add(n.data.thumb);
  }
  return used;
}

/** An Inbox item for every loose file of a folder, those a card uses too: the screen leaves out what its cards use now. */
export const looseInbox = (files: Set<string>, fileUrl: (f: string) => string, thumbs: Set<string> = new Set()): InboxItem[] => looseFiles(files).map((f) => inboxItem(f, fileUrl, thumbs));

/** The loose files no card uses: what the Inbox shows. The same array when every file is free. */
export function unusedItems(items: InboxItem[], nodes: BoardNode[]): InboxItem[] {
  const used = usedFiles(nodes);
  const left = items.filter((i) => !used.has(i.file));
  return left.length === items.length ? items : left;
}

/** Parsed board.json, an empty board when there is none, or "broken". */
function readBoard(board: unknown): { nodes: unknown[]; edges: unknown[] } | "broken" {
  if (board === null || board === undefined) return { nodes: [], edges: [] };
  let b = board;
  if (typeof b === "string") {
    try {
      b = JSON.parse(b);
    } catch {
      return "broken";
    }
  }
  if (!isObj(b) || b.version !== 1 || !Array.isArray(b.nodes)) return "broken";
  return { nodes: b.nodes, edges: Array.isArray(b.edges) ? b.edges : [] };
}

type Card = (file: string, thumb?: string) => MediaData;

function readNode(raw: unknown, card: Card): BoardNode | null {
  if (!isObj(raw) || typeof raw.id !== "string" || raw.id === "") return null;
  const pos = isObj(raw.position) ? raw.position : {};
  const base: { id: string; position: Pos; width?: number; height?: number; parentId?: string; draggable?: false; deletable?: false } = {
    id: raw.id,
    position: { x: num(pos.x, 0), y: num(pos.y, 0) },
  };
  if (isNum(raw.width)) base.width = raw.width;
  if (isNum(raw.height)) base.height = raw.height;
  if (typeof raw.parentId === "string" && raw.parentId !== "") base.parentId = raw.parentId;
  if (raw.locked === true) Object.assign(base, { draggable: false, deletable: false });
  const data = isObj(raw.data) ? raw.data : {};
  switch (raw.type) {
    case "media": {
      if (!isPlainName(raw.file)) return null;
      const thumb = isPlainName(raw.thumb) ? raw.thumb : undefined;
      // Older board.json files also hold `meta` and `facts`: made-up demo values, ignored.
      const d = card(raw.file, thumb);
      d.tw = num(raw.tw, d.tw);
      d.ar = num(raw.ar, d.ar);
      if (typeof raw.frame === "string" && raw.frame !== "") d.frame = raw.frame;
      if (raw.live === true && d.kind === "Link") d.live = true;
      if (d.live && raw.whole === true) d.whole = true;
      if (raw.flip === true) d.flip = true;
      if (raw.gray === true) d.gray = true;
      return { ...base, type: "media", data: d };
    }
    case "memo": {
      const d: MemoData = { text: str(data.text), author: str(data.author) };
      if (data.look === "text" || data.look === "shape" || data.look === "emoji") d.look = data.look;
      Object.assign(d, readStyle(data, styleKeysOf(d.look)));
      if (!d.look && ((data.color !== "blue" && MEMO_COLORS.includes(data.color as MemoColor)) || isHex(data.color))) d.color = data.color as FileMemoData["color"];
      return { ...base, type: "memo", data: d };
    }
    case "comment": {
      const d: CommentData = { author: str(data.author), text: str(data.text) };
      if (isTime(data.at)) d.at = data.at;
      const replies = readReplies(data.replies);
      if (replies.length > 0) d.replies = replies;
      if (data.resolved === true) d.resolved = true;
      return { ...base, type: "comment", data: d };
    }
    case "frame": {
      const d: FrameData = { title: str(data.title) };
      return { ...base, type: "frame", data: d };
    }
    case "page":
      if (typeof data.page !== "string" || accessOf(data.page) === "hidden") return null;
      return { ...base, type: "page", data: { page: data.page } };
    case "ink": {
      const pts = Array.isArray(data.points) ? data.points.filter(isNum) : [];
      if (pts.length < 4 || pts.length % 2 !== 0 || !isNum(data.vw) || !isNum(data.vh)) return null;
      const d: InkData = { points: pts, vw: data.vw, vh: data.vh, ...readStyle(data, ["ink", "width"]) };
      return { ...base, type: "ink", data: d };
    }
    default:
      return null;
  }
}

/**
 * Video, PSD and AI originals cannot be shown by <img>: their card shows the Quick Look preview if
 * there is one. A file with an image extension (demo seed) is its own preview.
 */
export const showsPreview = ({ kind, file }: Pick<MediaData, "kind" | "file">): boolean => !file.endsWith(".md") && kind !== "Image" && kindOf(file) !== "Image";

/**
 * A card with its md's text on disk taken in. `base`: the text the app last read or wrote for it. A
 * value the app changed since stays (and is still to be saved); everything else follows the disk.
 */
export function takeMd(d: MediaData, base: string | undefined, disk: string): MediaData {
  const { front, body } = parseMd(mergeMd(base, mediaMd(d), disk) ?? disk);
  const kind = parseMd(disk).front.kind;
  const { reason: _r, source: _s, added: _a, note: _n, pins: _p, ...rest } = d;
  const out: MediaData = { ...rest, verdict: front.verdict ?? null, mdText: disk };
  // The app never edits kind, and a link is one by its file name.
  if (kind && kind !== "Link" && !d.file.endsWith(".md")) out.kind = kind;
  return Object.assign(out, frontValues(front, body));
}

/** Card values that an md may leave out; only those it has. */
export function frontValues(front: Front, body: string): Partial<MediaData> {
  return {
    ...(front.reason && { reason: front.reason }),
    ...(front.source && { source: front.source }),
    ...(front.added && { added: front.added }),
    ...(front.pins?.length && { pins: front.pins }),
    ...(body !== "" && { note: body }),
  };
}

/** Card values for `file` from its md and the folder listing. */
function mediaData(
  file: string,
  md: Map<string, string>,
  files: Set<string>,
  sizes: Map<string, number>,
  fileUrl: (f: string) => string,
  thumb?: string,
  thumbs: Set<string> = new Set(),
): MediaData {
  const isLink = file.endsWith(".md");
  const text = md.get(isLink ? file : `${file}.md`);
  const { front, body } = text === undefined ? { front: {} as Front, body: "" } : parseMd(text);
  // Link iff the file is an md, whatever the frontmatter says, so md names stay apart from originals.
  const kind = isLink ? "Link" : front.kind && front.kind !== "Link" ? front.kind : guessKind(file);
  const shown = isLink ? thumb : file;
  const preview = showsPreview({ kind, file });
  const previewName = `${file}.png`;
  const d: MediaData = {
    kind,
    name: isLink ? file.slice(0, -3) : file,
    file,
    // A link whose page has been pictured shows that picture (.thumbs/<md name>.png).
    src: preview || (isLink && thumbs.has(previewName)) ? (thumbs.has(previewName) ? fileUrl(`.thumbs/${previewName}`) : "") : shown && files.has(shown) ? fileUrl(shown) : "",
    ...(kind === "Audio" ? { tw: AUDIO_TW, ar: AUDIO_AR } : { tw: GRID_TW, ar: DEFAULT_AR }),
    verdict: front.verdict ?? null,
  };
  if (thumb) d.thumb = thumb;
  Object.assign(d, frontValues(front, body));
  if (text !== undefined) d.mdText = text;
  if (!files.has(file)) d.missing = true;
  // A link's md is not the reference, so it gets no file size.
  const bytes = isLink ? undefined : sizes.get(file);
  if (bytes) d.bytes = bytes;
  if (!isLink && (kind === "Video" || kind === "Audio") && kindOf(file) === kind) d.play = fileUrl(file);
  return d;
}

function readEdge(raw: unknown): Edge | null {
  if (!isObj(raw)) return null;
  const { id, source, target } = raw;
  const claude = readMark(raw.claude);
  if (typeof id !== "string" || typeof source !== "string" || typeof target !== "string" || source === target) return null;
  const data = { ...readArrowStyle(raw), ...(claude ? { claude } : {}) };
  return {
    id,
    source,
    target,
    sourceHandle: typeof raw.sourceHandle === "string" ? raw.sourceHandle : null,
    targetHandle: typeof raw.targetHandle === "string" ? raw.targetHandle : null,
    type: "elbow",
    ...(Object.keys(data).length > 0 ? { data } : {}),
  };
}

/** Clears parentIds that point at no node, at the node itself, or into a parent loop. */
function dropBadParents(nodes: BoardNode[]): BoardNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const clear = (n: BoardNode): BoardNode => {
    const { parentId: _p, ...rest } = n;
    const next = rest as BoardNode;
    byId.set(n.id, next);
    return next;
  };
  return nodes.map((n) => {
    if (!n.parentId) return n;
    if (!byId.has(n.parentId)) return clear(n);
    const trail = new Set<string>([n.id]);
    for (let p: string | undefined = n.parentId; p; p = byId.get(p)?.parentId) {
      if (trail.has(p)) return clear(n);
      trail.add(p);
    }
    return n;
  });
}

/** A fresh board from every original in the folder: 4 columns of 320×300 cells, md values read in. */
function gridBoard(files: Set<string>, card: Card): BoardNode[] {
  const out: BoardNode[] = [];
  for (const f of looseFiles(files)) {
    out.push({
      id: newId("media", out),
      type: "media",
      position: { x: (out.length % GRID_COLS) * GRID_W, y: Math.floor(out.length / GRID_COLS) * GRID_H },
      data: card(f),
    });
  }
  return out;
}

/**
 * Folder entries that stand for a reference, sorted: not board.json, backups, dot files or temp
 * files. A "<original>.md" belongs to its original; only an md without one counts (as a link).
 */
function looseFiles(files: Set<string>): string[] {
  return [...files]
    .filter((f) => f !== "board.json" && !f.startsWith(".") && !f.endsWith(".bak") && !f.endsWith(".tmp"))
    .filter((f) => !(f.endsWith(".md") && files.has(f.slice(0, -3))))
    .sort();
}

/**
 * What an <img> may show for an original: a picture itself, anything else its Quick Look preview, or null.
 * Never a video itself: WebKit plays one in an <img>, in a loop, and reads the whole file again as it goes.
 */
export function pictureOf(file: string, thumbs: Set<string>): string | null {
  if (kindOf(file) === "Image") return file;
  return thumbs.has(`${file}.png`) ? `.thumbs/${file}.png` : null;
}

function inboxItem(file: string, fileUrl: (f: string) => string, thumbs: Set<string>): InboxItem {
  const isLink = file.endsWith(".md");
  const picture = isLink ? null : pictureOf(file, thumbs);
  return {
    file,
    name: isLink ? file.slice(0, -3) : file,
    src: picture ? fileUrl(picture) : "",
    tw: INBOX_TW,
    ar: INBOX_AR,
    from: "board",
    kind: guessKind(file),
  };
}

/** Kind from the extension, used when the md has none. */
function guessKind(file: string): MediaData["kind"] {
  if (file.toLowerCase().endsWith(".md")) return "Link";
  return kindOf(file) ?? "Image";
}

/** A bare file name inside the board folder (no path parts). */
function isPlainName(v: unknown): v is string {
  return typeof v === "string" && v !== "" && v !== "." && v !== ".." && !v.includes("/") && !v.includes("\\");
}

const isTime = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

/** The replies that can be read, each id once. */
function readReplies(v: unknown): Reply[] {
  const out: Reply[] = [];
  for (const r of Array.isArray(v) ? (v as unknown[]) : []) {
    if (!isObj(r) || typeof r.id !== "string" || r.id === "" || typeof r.author !== "string" || typeof r.text !== "string" || !isTime(r.at)) continue;
    if (!out.some((x) => x.id === r.id)) out.push({ id: r.id, author: r.author, text: r.text, at: r.at });
  }
  return out;
}

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
function num(v: unknown, fallback: number): number {
  return isNum(v) ? v : fallback;
}
function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
