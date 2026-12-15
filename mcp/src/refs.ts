import { execFile } from "node:child_process";
import { AUDIO_EXT } from "../../src/ingest/rules.js";
import fs from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { nodeRect } from "../../src/board/model/rects.js";
import { fromFiles } from "../../src/store/format.js";
import { parseMd, titleOf } from "../../src/store/md.js";
import { SAVED_DIR, savedFor } from "../../src/store/savedFiles.js";
import { TRANSCRIPTS_DIR, transcriptName } from "../../src/store/transcript.js";
import { isPinsHeader, type Pin, type PinKind, readPins } from "../../src/store/pins.js";
import { isObj, parseBoard, type RawBoard } from "../../src/store/merge.js";
import { nfc } from "../../src/store/text.js";

// Read-only model of the References root. Nothing here writes, renames or deletes (write.ts does).

export class RefsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefsError";
  }
}

export type Card = {
  /** A sound card's length in seconds. */
  length?: number;
  file: string;
  path: string;
  kind: string;
  /** The user's Steal / Skip pins. */
  pins: Pin[];
  /** A reason the user wrote before there were pins. */
  earlierNote: string | null;
  source: string | null;
  added: string | null;
  note: string | null;
  frame: string | null;
  links: string[];
  memos: number[];
  extra: string[];
  /** A web page card's title. */
  title?: string;
  /** What the user saved of the card's page, as file paths. */
  saved?: { pdf?: string; text?: string };
  /** The newest transcript of a video or sound card, as a file path. Read it with get_transcript. */
  transcript?: string;
};
/** Where an item is, in px on the canvas; `frameId`: the frame (or card) it belongs to. `claude`: Claude made it. */
export type Place = { id: string; x: number; y: number; w: number; h: number; frameId?: string; claude?: true };
export type Board = {
  name: string;
  path: string;
  cards: (Card & Partial<Place>)[];
  memos: ({ text: string; frame: string | null; links: string[]; look?: string; color?: string } & Partial<Place>)[];
  frames: string[];
  frameItems?: ({ title: string } & Place)[];
  arrows?: { id: string; from: string; to: string; claude?: true }[];
  /** Cards of wiki pages, pen strokes, the user's comments and second cards of one file: there to lay things out around. */
  others?: ({ type: string; file?: string; page?: string } & Place)[];
  warning?: string;
};
type TastePin = { board: string; file: string; pin: string; kind: PinKind; text: string; t?: number };

export function rootDir(): string {
  return process.env.TASTENOTE_ROOT || join(homedir(), "Assets", "References");
}

/** One path segment: no separators, no "..", not empty, not hidden. */
function segment(label: string, v: unknown): string {
  if (typeof v !== "string" || v === "" || v.includes("/") || v.includes("\\") || v.includes("\0") || v.startsWith(".")) {
    throw new RefsError(`${label} 이름이 올바르지 않아요: ${JSON.stringify(v)}`);
  }
  return v;
}

async function realRoot(): Promise<string> {
  try {
    return await fs.realpath(rootDir());
  } catch {
    throw new RefsError(`References 폴더를 열 수 없어요: ${rootDir()}`);
  }
}

/** realpath of `p`, which must exist and stay inside the root. */
async function inside(root: string, p: string, label: string): Promise<string> {
  let real: string;
  try {
    real = await fs.realpath(p);
  } catch {
    throw new RefsError(`${label}을(를) 찾을 수 없어요`);
  }
  if (real !== root && !real.startsWith(root + sep)) throw new RefsError(`${label}이(가) References 폴더 밖을 가리켜요`);
  return real;
}

/** The folder entry whose name equals `wanted` up to NFC/NFD; `wanted` itself when none does. */
async function actualName(dir: string, wanted: string): Promise<string> {
  try {
    const want = nfc(wanted);
    return (await fs.readdir(dir)).find((e) => e === wanted || nfc(e) === want) ?? wanted;
  } catch {
    return wanted;
  }
}

async function boardDir(root: string, board: string): Promise<string> {
  segment("보드", board);
  const real = await inside(root, join(rootDir(), await actualName(rootDir(), board)), `보드 "${board}"`);
  if (!(await fs.stat(real)).isDirectory()) throw new RefsError(`보드 "${board}"은(는) 폴더가 아니에요`);
  return real;
}

async function boardNames(root: string): Promise<string[]> {
  const names: string[] = [];
  for (const e of await fs.readdir(rootDir())) {
    if (e.startsWith(".")) continue;
    try {
      const real = await inside(root, join(rootDir(), e), e);
      if ((await fs.stat(real)).isDirectory()) names.push(e);
    } catch {
      // not a folder inside the root: not a board
    }
  }
  return names.sort();
}

const VIDEO = new Set(["mp4", "mov", "m4v", "webm", "mkv", "avi"]);
function guessKind(file: string): string {
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  if (file.toLowerCase().endsWith(".md")) return "Link";
  if (VIDEO.has(ext)) return "Video";
  if (AUDIO_EXT.has(ext)) return "Audio";
  if (ext === "psd") return "PSD";
  if (ext === "ai") return "AI";
  return "Image";
}

const mdOf = (file: string) => (file.endsWith(".md") ? file : `${file}.md`);

/** A sound's length in seconds as macOS reads it (to 0.1 s), or nothing. */
function lengthOf(path: string): Promise<number | undefined> {
  return new Promise((done) => {
    execFile("/usr/bin/afinfo", [path], { timeout: 10_000 }, (e, out) => {
      const found = e ? null : /estimated duration: ([0-9.]+) sec/.exec(out);
      const seconds = found ? Math.round(Number(found[1]) * 10) / 10 : 0;
      done(seconds > 0 ? seconds : undefined);
    });
  });
}

/** Gives each sound card its length. */
async function measureSound(root: string, dir: string, cards: Card[]): Promise<void> {
  for (const c of cards) {
    if (c.kind !== "Audio") continue;
    const real = await inside(root, join(dir, c.file), "sound").catch(() => null);
    const length = real === null ? undefined : await lengthOf(real);
    if (length !== undefined) c.length = length;
  }
}

/** The md text of `file` if it exists and stays inside the root; null otherwise. */
async function readMd(root: string, dir: string, file: string): Promise<string | null> {
  try {
    const real = await inside(root, join(dir, mdOf(file)), "md");
    return await fs.readFile(real, "utf8");
  } catch {
    return null;
  }
}

/** The app's rule (src/store/format.ts): an md file is a Link whatever its frontmatter says; otherwise a hand-set kind other than Link, else guessed from the extension. */
function kindOf(file: string, front: { kind?: string }): string {
  return file.endsWith(".md") ? "Link" : front.kind && front.kind !== "Link" ? front.kind : guessKind(file);
}

/** The unknown lines of a card, without the pins block: its pins are given on their own. */
function unread(extra: string[]): string[] {
  const out: string[] = [];
  let inPins = false;
  for (let i = 0; i < extra.length; i++) {
    const line = extra[i];
    if (isPinsHeader(line)) inPins = readPins(extra.slice(i)) !== null;
    else if (!/^([ \t#-]|$)/.test(line)) inPins = false;
    if (!inPins) out.push(line);
  }
  return out;
}

function makeCard(dir: string, file: string, md: string | null, frame: string | null, links: string[], memos: number[] = [], saved: string[] = [], written: string[] = []): Card {
  const { front, body } = md === null ? { front: {}, body: "" } : parseMd(md);
  const note = body.trim() === "" ? null : body.replace(/\s+$/, "");
  const kind = kindOf(file, front);
  const link = kind === "Link";
  const extra = unread(front.extra ?? []);
  const title = link ? titleOf(md ?? undefined) : null;
  const kept = link ? savedFor(saved, file) : undefined;
  const spoken = kind === "Video" || kind === "Audio" ? transcriptName(written, file) : undefined;
  return {
    ...(spoken ? { transcript: join(dir, TRANSCRIPTS_DIR, spoken) } : {}),
    ...(title ? { title } : {}),
    ...(kept ? { saved: { ...(kept.pdf ? { pdf: join(dir, SAVED_DIR, kept.pdf) } : {}), ...(kept.md ? { text: join(dir, SAVED_DIR, kept.md) } : {}) } } : {}),
    file,
    path: join(dir, file),
    kind,
    pins: front.pins ?? [],
    earlierNote: front.reason?.trim() ? front.reason : null,
    source: front.source ?? null,
    added: front.added ?? null,
    note,
    frame,
    links,
    memos,
    extra: title ? extra.filter((l) => !/^title[ \t]*:/.test(l)) : extra,
  };
}

const savedNames = (dir: string) => fs.readdir(join(dir, SAVED_DIR)).catch(() => [] as string[]);
const writtenNames = (dir: string) => fs.readdir(join(dir, TRANSCRIPTS_DIR)).catch(() => [] as string[]);

/** At most this much of a saved page goes to Claude. */
const TEXT_MAX = 100_000;

/** The newest saved text of a card's page, or null. */
export async function pageText(card: Card): Promise<string | null> {
  if (!card.saved?.text) return null;
  const root = await realRoot();
  const text = await fs.readFile(await inside(root, card.saved.text, "saved text"), "utf8").catch(() => null);
  return text === null ? null : text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}\n(cut here)` : text;
}

const plainName = (v: unknown): v is string =>
  typeof v === "string" && v !== "" && v !== "." && v !== ".." && !v.includes("/") && !v.includes("\\");

/** Folder entries that stand for a reference: not board.json, hidden, backups; an md only when it has no original. */
function looseFiles(entries: string[]): string[] {
  const all = new Set(entries);
  return entries
    .filter((f) => f !== "board.json" && !f.startsWith(".") && !f.endsWith(".bak") && !f.endsWith(".tmp"))
    .filter((f) => !(f.endsWith(".md") && all.has(f.slice(0, -3))))
    .sort();
}

let boardRead: (dir: string, board: RawBoard) => void = () => {};
/** `f` hears of every board.json handed out by getBoard, with its real folder. */
export const onBoardRead = (f: typeof boardRead) => { boardRead = f; };

/** The real folder of a board, for writing. */
export const openBoardDir = async (board: string) => boardDir(await realRoot(), board);
/** board.json of a board folder, for reading. */
export async function boardFile(dir: string): Promise<RawBoard> {
  const b = parseBoard(await fs.readFile(await inside(await realRoot(), join(dir, "board.json"), "board.json"), "utf8"));
  if (!b) throw new RefsError("board.json of this board is broken; open it in Tastenote first");
  return b;
}
export async function boardDirs(): Promise<{ name: string; dir: string }[]> {
  const root = await realRoot();
  return Promise.all((await boardNames(root)).map(async (name) => ({ name, dir: await boardDir(root, name) })));
}

/** Adds ids and places to what loadBoard read. An item the app cannot show has none. */
function withPlaces(b: Board, raw: RawBoard): Board {
  const { nodes, edges } = fromFiles({ board: raw, md: new Map(), files: new Set(), fileUrl: () => "" });
  const round = (v: number) => Math.round(v * 10) / 10;
  const place = (n: (typeof nodes)[number]): Place => {
    const { x, y, w, h } = nodeRect(nodes, n.id);
    return { id: n.id, x: round(x), y: round(y), w: round(w), h: round(h), ...(n.parentId ? { frameId: n.parentId } : {}), ...(n.data.claude?.made ? { claude: true as const } : {}) };
  };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const cardOf = new Map(b.cards.map((c) => [c.file, c]));
  const others: NonNullable<Board["others"]> = [];
  const placed = new Set<string>();
  for (const n of nodes) {
    if (n.type === "media" && cardOf.has(n.data.file) && !placed.has(n.data.file)) {
      placed.add(n.data.file);
      Object.assign(cardOf.get(n.data.file)!, place(n));
    } else if (n.type === "media") others.push({ type: "card", file: n.data.file, ...place(n) });
    else if (n.type === "page") others.push({ type: "page", page: n.data.page, ...place(n) });
    else if (n.type === "ink" || n.type === "comment") others.push({ type: n.type, ...place(n) });
  }
  // Memos keep the order (and count) that cards[].memos points into.
  const rawMemos = raw.nodes.filter(isObj).filter((n) => typeof n.id === "string" && n.id !== "" && n.type === "memo");
  rawMemos.forEach((m, i) => {
    const n = byId.get(m.id as string);
    if (n?.type === "memo" && b.memos[i]) Object.assign(b.memos[i], { ...(n.data.look ? { look: n.data.look } : {}), ...(n.data.color ?? n.data.ink ? { color: n.data.color ?? n.data.ink } : {}) }, place(n));
  });
  return {
    ...b,
    frameItems: nodes.flatMap((n) => (n.type === "frame" ? [{ title: n.data.title, ...place(n) }] : [])),
    arrows: edges.map((e) => ({ id: e.id, from: e.source, to: e.target, ...((e.data?.claude as { made?: true } | undefined)?.made ? { claude: true as const } : {}) })),
    others,
  };
}

async function loadBoard(root: string, name: string, places = false): Promise<Board> {
  const dir = await boardDir(root, name);
  const path = join(rootDir(), await actualName(rootDir(), name));
  let json: unknown;
  let warning: string | undefined;
  try {
    json = JSON.parse(await fs.readFile(await inside(root, join(dir, "board.json"), "board.json"), "utf8"));
    if (!isObj(json) || json.version !== 1 || !Array.isArray(json.nodes)) throw new Error("shape");
  } catch {
    json = undefined;
    warning = "board.json을 읽을 수 없어 폴더의 파일로 카드를 만들었어요 (연결·프레임 정보 없음)";
  }
  if (json === undefined) {
    const files = looseFiles((await fs.readdir(dir, { withFileTypes: true })).filter((e) => !e.isDirectory()).map((e) => e.name));
    const [saved, written] = await Promise.all([savedNames(dir), writtenNames(dir)]);
    const cards = await Promise.all(files.map(async (f) => makeCard(path, f, await readMd(root, dir, f), null, [], [], saved, written)));
    return { name, path, cards, memos: [], frames: [], warning };
  }

  const b = json as { nodes: unknown[]; edges?: unknown };
  const nodes = b.nodes.filter(isObj).filter((n) => typeof n.id === "string" && n.id !== "");
  const frameTitles = new Map<string, string>();
  for (const n of nodes) {
    if (n.type === "frame") frameTitles.set(n.id as string, isObj(n.data) && typeof n.data.title === "string" ? n.data.title : "");
  }
  const frameOf = (n: Record<string, unknown>) => (typeof n.parentId === "string" ? (frameTitles.get(n.parentId) ?? null) : null);
  const fileOf = new Map<string, string>();
  for (const n of nodes) if (n.type === "media" && plainName(n.file)) fileOf.set(n.id as string, n.file);

  const links = new Map<string, string[]>();
  const link = (from: string, to: string) => {
    const l = links.get(from) ?? [];
    if (!l.includes(to)) l.push(to);
    links.set(from, l);
  };
  const memoIndex = new Map<string, number>();
  for (const n of nodes) if (n.type === "memo") memoIndex.set(n.id as string, memoIndex.size);
  const memoLinks = new Map<number, string[]>();
  const cardMemos = new Map<string, number[]>();
  const wire = (memo: number, file: string) => {
    const l = memoLinks.get(memo) ?? [];
    if (!l.includes(file)) l.push(file);
    memoLinks.set(memo, l);
    const m = cardMemos.get(file) ?? [];
    if (!m.includes(memo)) m.push(memo);
    cardMemos.set(file, m);
  };
  for (const e of Array.isArray(b.edges) ? b.edges : []) {
    if (!isObj(e) || typeof e.source !== "string" || typeof e.target !== "string") continue;
    const s = fileOf.get(e.source);
    const t = fileOf.get(e.target);
    const ms = memoIndex.get(e.source);
    const mt = memoIndex.get(e.target);
    if (ms !== undefined && t !== undefined) wire(ms, t);
    else if (mt !== undefined && s !== undefined) wire(mt, s);
    if (s === undefined || t === undefined || s === t) continue;
    link(s, t);
    link(t, s);
  }

  const cards: Card[] = [];
  const seen = new Set<string>();
  const memos: Board["memos"] = [];
  const [saved, written] = await Promise.all([savedNames(dir), writtenNames(dir)]);
  for (const n of nodes) {
    if (n.type === "media" && plainName(n.file) && !seen.has(n.file)) {
      seen.add(n.file);
      cards.push(makeCard(path, n.file, await readMd(root, dir, n.file), frameOf(n), links.get(n.file) ?? [], cardMemos.get(n.file) ?? [], saved, written));
    } else if (n.type === "memo") {
      memos.push({ text: isObj(n.data) && typeof n.data.text === "string" ? n.data.text : "", frame: frameOf(n), links: memoLinks.get(memos.length) ?? [] });
    }
  }
  const out = { name, path, cards, memos, frames: [...frameTitles.values()], warning };
  if (!places) return out;
  const board = { ...json as RawBoard, edges: Array.isArray(b.edges) ? b.edges : [] };
  boardRead(dir, board);
  return withPlaces(out, board);
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function listBoards() {
  const root = await realRoot();
  const out: { name: string; cards: number; steal: number; skip: number; warning?: string }[] = [];
  for (const name of await boardNames(root)) {
    let b: Board;
    try {
      b = await loadBoard(root, name);
    } catch (e) {
      out.push({ name, cards: 0, steal: 0, skip: 0, warning: `보드를 읽을 수 없어요: ${reason(e)}` });
      continue;
    }
    const pins = b.cards.flatMap((c) => c.pins);
    const item: (typeof out)[number] = {
      name,
      cards: b.cards.length,
      steal: pins.filter((x) => x.kind === "steal").length,
      skip: pins.filter((x) => x.kind === "skip").length,
    };
    if (b.warning) item.warning = b.warning;
    out.push(item);
  }
  return out;
}

export async function getBoard(board: string): Promise<Board> {
  const root = await realRoot();
  const b = await loadBoard(root, board, true);
  // Only where a card is read: counting or searching boards does not open their sounds.
  await measureSound(root, await boardDir(root, board), b.cards);
  if (b.warning === undefined) delete b.warning;
  return b;
}

/** The cards of a board, for showing beside something else: Claude has not read the board by this, so what the user changed on it stays unread. */
export async function boardCards(board: string): Promise<Card[]> {
  return (await loadBoard(await realRoot(), board)).cards;
}

export async function getReference(board: string, file: string): Promise<Card & { md: string | null }> {
  segment("파일", file);
  const root = await realRoot();
  const dir = await boardDir(root, board);
  const b = await loadBoard(root, board);
  const card = b.cards.find((c) => c.file === file) ?? b.cards.find((c) => nfc(c.file) === nfc(file));
  if (!card) throw new RefsError(`보드 "${board}"에 카드 "${file}"이(가) 없어요`);
  await inside(root, join(dir, card.file), `파일 "${file}"`);
  await measureSound(root, dir, [card]);
  return { ...card, md: await readMd(root, dir, card.file) };
}

/** A video or sound card and where its file really is, inside the root. */
export async function mediaFile(board: string, file: string): Promise<{ card: Card; real: string }> {
  const card = await getReference(board, file);
  if (card.kind !== "Video" && card.kind !== "Audio") throw new RefsError(`card "${card.file}" is not a video or sound`);
  return { card, real: await inside(await realRoot(), card.path, `파일 "${card.file}"`) };
}

/** A transcript's text, or null. */
export async function transcriptText(card: Card): Promise<string | null> {
  if (!card.transcript) return null;
  const real = await inside(await realRoot(), card.transcript, "transcript");
  return fs.readFile(real, "utf8");
}

/**
 * Real path of the file to preview for a card: the file itself for an Image card, `.thumbs/<file>.png`
 * for other kinds (null when missing). Both must resolve inside the root.
 */
export async function previewSource(board: string, file: string): Promise<string | null> {
  const card = await getReference(board, file);
  const root = await realRoot();
  const dir = await boardDir(root, board);
  // The original only when the app would show it itself: never an md, and only an Image card or an image extension.
  const f = card.file;
  if (!f.endsWith(".md") && (card.kind === "Image" || guessKind(f) === "Image")) return inside(root, join(dir, f), `파일 "${f}"`);
  const thumb = join(dir, ".thumbs", `${f}.png`);
  try {
    await fs.realpath(thumb);
  } catch {
    return null; // no thumbnail
  }
  return inside(root, thumb, "썸네일"); // a thumbnail that escapes the root is an error
}

/** Where the file of a video card is, for a picture of one of its frames. Must resolve inside the root. */
export async function originalSource(board: string, file: string): Promise<string> {
  const card = await getReference(board, file);
  const root = await realRoot();
  return inside(root, join(await boardDir(root, board), card.file), `파일 "${card.file}"`);
}

/** The user's pins, and the reasons they wrote before there were pins. */
export async function getTaste(board?: string) {
  const root = await realRoot();
  const names = board === undefined ? await boardNames(root) : [board];
  const pins: TastePin[] = [];
  const earlierNotes: { board: string; file: string; note: string }[] = [];
  const warnings: string[] = [];
  for (const name of names) {
    let b: Board;
    try {
      b = await loadBoard(root, name);
    } catch (e) {
      if (board !== undefined) throw e;
      warnings.push(`보드 "${name}"을(를) 건너뛰었어요: ${reason(e)}`);
      continue;
    }
    for (const c of b.cards) {
      for (const x of c.pins) pins.push({ board: name, file: c.file, pin: x.id, kind: x.kind, text: x.text, ...(x.t !== undefined ? { t: x.t } : {}) });
      if (c.earlierNote !== null) earlierNotes.push({ board: name, file: c.file, note: c.earlierNote });
    }
  }
  return { pins, earlierNotes, warnings };
}

/** With `pin`, only cards where a pin of that kind holds the query. */
export async function search(query: string, pin?: PinKind): Promise<{ results: (Card & { board: string })[]; warnings: string[] }> {
  const root = await realRoot();
  const q = nfc(query).toLowerCase();
  const holds = (parts: (string | null)[]) => nfc(parts.filter((s): s is string => s !== null).join("\n")).toLowerCase().includes(q);
  const results: (Card & { board: string })[] = [];
  const warnings: string[] = [];
  for (const name of await boardNames(root)) {
    let b: Board;
    try {
      b = await loadBoard(root, name);
    } catch (e) {
      warnings.push(`보드 "${name}"을(를) 건너뛰었어요: ${reason(e)}`);
      continue;
    }
    for (const c of b.cards) {
      const hit = pin ? c.pins.some((x) => x.kind === pin && holds([x.text])) : holds([c.file, c.earlierNote, c.note, c.source, ...c.pins.map((x) => x.text)]);
      if (hit) results.push({ ...c, board: name });
    }
  }
  return { results, warnings };
}
