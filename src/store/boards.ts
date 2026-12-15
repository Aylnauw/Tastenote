import type { Edge } from "@xyflow/react";
import { demoEdges, demoNodes } from "../board/demo";
import { SAVED_DIR } from "./savedFiles";
import { TRANSCRIPTS_DIR } from "./transcript";
import type { BoardNode, BoardRef, InboxItem } from "../board/types";
import { kindOf, today } from "../ingest/rules";
import { CHANGES_DIR, type ChangeRecord, isChangeId, newestFirst, parseChange } from "./changes";
import { type BoardFile, fromFiles, looseInbox, mergeMd, pictureOf, planWrites, toFiles } from "./format";
import type { BoardFs } from "./fs";
import { viewOf } from "./live";
import { mergeBoard, parseBoard, type RawBoard } from "./merge";
import { fold } from "./text";

export type { BoardRef };

// A board is a folder in the references root: originals, "<original>.md" and board.json.

/** What a board folder holds besides board.json. `stamps`: per md, what its listing said when it was read. */
export type Scan = {
  files: Set<string>;
  sizes: Map<string, number>;
  thumbs: Set<string>;
  /** The names in "Saved pages". */
  saved: Set<string>;
  /** The names in "Transcripts". */
  transcripts: Set<string>;
  md: Map<string, string>;
  unreadable: string[];
  stamps: Map<string, string>;
};
export const emptyScan = (): Scan => ({ files: new Set(), sizes: new Map(), thumbs: new Set(), saved: new Set(), transcripts: new Set(), md: new Map(), unreadable: [], stamps: new Map() });

/** `base`: board.json as last synced, as the app would write it. `scan`: the folder as read. */
export type LoadedBoard = { name: string; nodes: BoardNode[]; edges: Edge[]; inbox: InboxItem[]; known: Map<string, string>; base: BoardFile; scan: Scan };

const BOARD_JSON = "board.json";
const DEMO_BOARD = "Motion refs, Dec";
const UNTITLED = "Untitled";
const MAX_NAME = 100;
/** Seeded into the demo board's folder so its Inbox shows one waiting file, as in the M2 design. */
const DEMO_INBOX = { url: "/demo/inbox.jpg", file: "IMG_6837.jpg" };

const join = (board: string, file: string) => `${board}/${file}`;

/** Stands for an md the app could not read in `known`: saveBoard never writes over it. */
const UNREADABLE = "\u0000unreadable";
/** readText, with a failure (permissions, IO) as UNREADABLE instead of a rejection. */
const readOrMark = (fs: BoardFs, rel: string): Promise<string | null> =>
  fs.readText(rel).catch((e: unknown) => {
    console.error(`could not read ${rel}`, e);
    return UNREADABLE;
  });

/** Folder-safe board name: trimmed, "/" and ":" as "-", no leading dots, at most 100 characters. */
export function safeBoardName(raw: string): string | null {
  const s = raw.trim().replace(/[/:]/g, "-").replace(/^\.+/, "").trim();
  const name = [...s].slice(0, MAX_NAME).join("").trimEnd();
  return name === "" ? null : name;
}

/** macOS folders compare without case (and Unicode normalization). */
const sameName = (a: string, b: string) => fold(a) === fold(b);

/** Board folders, newest board.json first; thumb is the picture of the first media card whose original is there. */
export async function listBoards(fs: BoardFs): Promise<BoardRef[]> {
  const dirs = (await fs.list("")).filter((e) => e.isDir && !e.name.startsWith("."));
  const rows = await Promise.all(
    dirs.map(async (d) => {
      // One folder or board.json the app cannot read still lists its board (without a thumb).
      const entries = await fs.list(d.name).catch(() => []);
      const files = new Set(entries.filter((e) => !e.isDir).map((e) => e.name));
      const json = entries.find((e) => e.name === BOARD_JSON && !e.isDir);
      const text = json ? await readOrMark(fs, join(d.name, BOARD_JSON)) : null;
      const shown = text === UNREADABLE ? null : boardThumb(text, files);
      const previews = shown && kindOf(shown) !== "Image" ? await fs.list(join(d.name, ".thumbs")).catch(() => []) : [];
      const thumb = shown && pictureOf(shown, new Set(previews.map((e) => e.name)));
      const ref: BoardRef = { id: d.name, name: d.name, thumb: thumb && fs.fileUrl(join(d.name, thumb)) };
      return { ref, mtime: json?.mtimeMs ?? 0 };
    }),
  );
  rows.sort((a, b) => b.mtime - a.mtime || a.ref.id.localeCompare(b.ref.id));
  return rows.map((r) => r.ref);
}

/** File name of the original (a link: its picture) of the first media card that is present, or null. */
function boardThumb(text: string | null, files: Set<string>): string | null {
  if (text === null) return null;
  let b: unknown;
  try {
    b = JSON.parse(text);
  } catch {
    return null;
  }
  const nodes = (b as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes)) return null;
  for (const n of nodes as Record<string, unknown>[]) {
    if (!n || n.type !== "media" || typeof n.file !== "string") continue;
    const shown = n.file.endsWith(".md") ? n.thumb : n.file;
    // A sound has no picture.
    if (typeof shown === "string" && files.has(shown) && kindOf(shown) !== "Audio") return shown;
  }
  return null;
}

/** Lists a board folder and reads its md files; one whose size and date are as in `prev` is not read again. */
export async function scanBoard(fs: BoardFs, name: string, prev: Scan = emptyScan()): Promise<Scan> {
  const [entries, thumbs, saved, transcripts] = await Promise.all([fs.list(name), fs.list(join(name, ".thumbs")).catch(() => []), fs.list(join(name, SAVED_DIR)).catch(() => []), fs.list(join(name, TRANSCRIPTS_DIR)).catch(() => [])]);
  const plain = entries.filter((e) => !e.isDir);
  const out: Scan = {
    ...emptyScan(),
    files: new Set(plain.map((e) => e.name)),
    sizes: new Map(plain.map((e) => [e.name, e.size])),
    thumbs: new Set(thumbs.filter((e) => !e.isDir).map((e) => e.name)),
    saved: new Set(saved.filter((e) => !e.isDir).map((e) => e.name)),
    transcripts: new Set(transcripts.filter((e) => !e.isDir && e.name.endsWith(".md")).map((e) => e.name)),
  };
  const mds = plain.filter((e) => e.name.endsWith(".md"));
  const texts = await Promise.all(
    mds.map(({ name: f, mtimeMs, size }) => {
      const old = prev.md.get(f);
      return old !== undefined && prev.stamps.get(f) === `${mtimeMs}:${size}` ? old : readOrMark(fs, join(name, f));
    }),
  );
  mds.forEach(({ name: f, mtimeMs, size }, i) => {
    const t = texts[i];
    if (t === UNREADABLE) out.unreadable.push(f);
    else if (t !== null) {
      out.md.set(f, t);
      out.stamps.set(f, `${mtimeMs}:${size}`);
    }
  });
  return out;
}

/**
 * What Claude did to the board, newest first. Records never change once written, so those in `prev`
 * are not read again; the same array when nothing is new. One that cannot be read is left out.
 */
export async function readChanges(fs: BoardFs, name: string, prev: ChangeRecord[] = []): Promise<ChangeRecord[]> {
  const dir = join(name, CHANGES_DIR);
  const old = new Map(prev.map((c) => [c.id, c]));
  const ids = (await fs.list(dir).catch(() => [])).filter((e) => !e.isDir && e.name.endsWith(".json")).map((e) => e.name.slice(0, -5)).filter(isChangeId);
  if (ids.length === prev.length && ids.every((id) => old.has(id))) return prev;
  const all = await Promise.all(
    ids.map(async (id) => {
      const text = old.has(id) ? null : await fs.readText(join(dir, `${id}.json`)).catch(() => null);
      const c = old.get(id) ?? (text === null ? null : parseChange(text));
      return c?.id === id ? c : null;
    }),
  );
  return all.filter((c) => c !== null).sort(newestFirst);
}

/** An Inbox item for every loose file the scan found, those a card uses included (the screen leaves those out as the cards change). */
export const inboxOf = (fs: BoardFs, name: string, { files, thumbs }: Scan): InboxItem[] => looseInbox(files, (f) => fs.fileUrl(join(name, f)), thumbs);

/** Cards, arrows and inbox for a board.json of folder `name` with what `scan` found there. */
export const buildBoard = (fs: BoardFs, name: string, board: unknown, { md, files, sizes, thumbs, saved }: Scan) =>
  fromFiles({ board, md, files, sizes, thumbs, saved, fileUrl: (f) => fs.fileUrl(join(name, f)) });

/**
 * Reads a board folder. A broken or unreadable board.json is moved to "board.json.<stamp>.bak"
 * and the board rebuilt from the originals is saved at once. An md that cannot be read leaves its
 * card without md values and is never written by this session.
 */
export async function loadBoard(fs: BoardFs, name: string): Promise<LoadedBoard> {
  const scan = await scanBoard(fs, name);
  const board = scan.files.has(BOARD_JSON) ? await readOrMark(fs, join(name, BOARD_JSON)) : null;
  // UNREADABLE is not JSON, so fromFiles takes that board.json as broken.
  const r = buildBoard(fs, name, board, scan);
  let known = r.known;
  for (const f of scan.unreadable) known.set(f, UNREADABLE);
  if (r.broken) {
    await fs.rename(join(name, BOARD_JSON), join(name, backupName(scan.files)));
    known = await saveBoard(fs, name, r.nodes, r.edges, known);
  }
  return { name, nodes: r.nodes, edges: r.edges, inbox: r.inbox, known, base: toFiles(r.nodes, r.edges).board, scan };
}

/** "board.json.<YYYYMMDD-HHmmss>.bak" (local time), with "-2", "-3"… if that name is taken. */
function backupName(files: Set<string>, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  let out = `${BOARD_JSON}.${stamp}.bak`;
  for (let i = 2; files.has(out); i++) out = `${BOARD_JSON}.${stamp}-${i}.bak`;
  return out;
}

/**
 * Writes each card's md the app changed since `known` (what it last read or wrote for that md). The
 * md on disk is read again first and merged (mergeMd): the app's changes go in, an edit made outside
 * the app meanwhile stays. An md the app did not change is never written, nor one it cannot read
 * now: those are named in `unread`. A missing md is written whole. Returns the new `known`.
 */
async function writeMds(fs: BoardFs, name: string, { md, read }: ReturnType<typeof toFiles>, known: Map<string, string>) {
  const next = new Map(known);
  const unread: string[] = [];
  const failed: [string, unknown][] = [];
  await Promise.all(
    planWrites(md, known).map(async (f) => {
      const prev = known.get(f);
      if (prev === UNREADABLE) return;
      const ours = md.get(f)!;
      const disk = await readOrMark(fs, join(name, f));
      // Not readable now: left alone, and the save fails below so it is tried again.
      if (disk === UNREADABLE) {
        unread.push(f);
        return;
      }
      const text = disk === null ? ours : mergeMd(prev ?? read.get(f), ours, disk);
      try {
        if (text !== null && text !== disk) await fs.writeText(join(name, f), text);
      } catch (e) {
        // This one stays as it was known; the others that went through are kept in `next`, so a value set back later is written too.
        failed.push([f, e]);
        return;
      }
      next.set(f, ours);
    }),
  );
  return { known: next, unread, failed };
}

/** Everything else is on disk; failing shows "Not saved" and keeps the save pending (a retry merges again, no harm). */
export class UnreadError extends Error {
  /** The md files that could not be read, sorted. */
  readonly files: string[];
  constructor(unread: string[]) {
    const files = [...unread].sort();
    super(`could not read ${files.join(", ")}; not saved`);
    this.name = "UnreadError";
    this.files = files;
  }
}
const unreadError = (unread: string[]) => new UnreadError(unread);

/** Some md could not be written; the rest of the save went through, and the failed ones are tried again by the next save. */
export class WriteError extends Error {
  readonly files: string[];
  constructor(failed: [string, unknown][]) {
    const files = failed.map(([f]) => f).sort();
    super(`could not write ${files.join(", ")}: ${String(failed[0][1])}`);
    this.name = "WriteError";
    this.files = files;
  }
}

/** board.json could not be written after some md files were: what did go through is in `known`, so nothing in between is forgotten. */
export class HalfSaved extends Error {
  constructor(readonly known: Map<string, string>, readonly reason: unknown) {
    super(`board.json not saved: ${String(reason)}`);
    this.name = "HalfSaved";
  }
}

/**
 * Writes a board whole, over whatever board.json holds: only for a folder no one else writes yet
 * (the demo seed, a board just rebuilt). The open board is saved with `pushBoard`.
 */
export async function saveBoard(
  fs: BoardFs,
  name: string,
  nodes: BoardNode[],
  edges: Edge[],
  known: Map<string, string>,
): Promise<Map<string, string>> {
  const out = toFiles(nodes, edges);
  const r = await writeMds(fs, name, out, known);
  await fs.writeText(join(name, BOARD_JSON), boardText(out.board));
  if (r.unread.length) throw unreadError(r.unread);
  if (r.failed.length) throw new WriteError(r.failed);
  return r.known;
}

/** `disk`: board.json after the save, with what others wrote. `error`: some md could not be written; save again. */
export type Pushed = { known: Map<string, string>; pushed: BoardFile; disk: BoardFile; error?: Error };

/**
 * Saves the open board: the app's changes since `base` go into the board.json that is on disk now
 * (mergeBoard), so what Claude wrote meanwhile stays. Nothing new, nothing written. A board.json that
 * broke on disk is copied to a ".bak" first. A board folder that is gone is not made again: rejects.
 */
export async function pushBoard(
  fs: BoardFs,
  name: string,
  nodes: BoardNode[],
  edges: Edge[],
  known: Map<string, string>,
  base: BoardFile,
): Promise<Pushed> {
  const out = toFiles(nodes, edges);
  const rel = join(name, BOARD_JSON);
  let text = await fs.readText(rel);
  if (text === null && !(await fs.list("")).some((e) => e.isDir && e.name === name)) throw new Error(`board folder is gone: ${name}`);
  const r = await writeMds(fs, name, out, known);
  try {
    for (let tries = 0; ; tries++) {
      const next = await mergedText(fs, name, text, base, out.board);
      if (next === text) break;
      const s = await fs.swapText(rel, text, next);
      text = s.current;
      if (s.ok) break;
      if (tries > 50) throw new Error("board.json keeps changing; not saved");
    }
  } catch (e) {
    // The md files that were written stay known: a value set back by hand must be written over them.
    throw new HalfSaved(r.known, e);
  }
  const error = r.unread.length ? unreadError(r.unread) : r.failed.length ? new WriteError(r.failed) : undefined;
  return { known: r.known, pushed: out.board, disk: viewOf(text) ?? out.board, ...(error ? { error } : {}) };
}

/** board.json with the app's changes in; `text` itself when it needs none. */
async function mergedText(fs: BoardFs, name: string, text: string | null, base: BoardFile, ours: BoardFile): Promise<string> {
  if (text === null) return boardText(ours);
  const theirs = parseBoard(text);
  if (theirs === null) {
    const names = new Set((await fs.list(name)).map((e) => e.name));
    await fs.writeText(join(name, backupName(names)), text);
    return boardText(ours);
  }
  const m = mergeBoard(base as unknown as RawBoard, ours as unknown as RawBoard, theirs);
  return m.changed ? boardText(m.board) : text;
}

/** A board.json's text as the app writes it. */
export const boardText = (b: BoardFile | RawBoard) => `${JSON.stringify(b, null, 2)}\n`;

/** New folder with an empty board.json. Names that differ only in case count as taken. */
export async function createBoard(
  fs: BoardFs,
  raw: string,
  existing: BoardRef[],
): Promise<{ ok: true; name: string } | { ok: false; error: "empty" | "exists" }> {
  const name = safeBoardName(raw);
  if (name === null) return { ok: false, error: "empty" };
  // The disk is checked too: a stale list must never lead to overwriting another board.json.
  const onDisk = (await fs.list("")).map((e) => e.name);
  if ([...existing.map((b) => b.id), ...onDisk].some((n) => sameName(n, name))) return { ok: false, error: "exists" };
  const empty: BoardFile = { version: 1, nodes: [], edges: [] };
  await fs.writeText(join(name, BOARD_JSON), boardText(empty));
  return { ok: true, name };
}

/** "Untitled", or "Untitled 2", "Untitled 3"… when that name is taken (case ignored). */
export function untitledName(taken: string[]): string {
  for (let i = 1; ; i++) {
    const name = i === 1 ? UNTITLED : `${UNTITLED} ${i}`;
    if (!taken.some((n) => sameName(n, name))) return name;
  }
}

/** A new empty board named by `untitledName`; the user renames it later. */
export async function createUntitled(fs: BoardFs, existing: BoardRef[]): Promise<{ ok: true; name: string } | { ok: false; error: "empty" | "exists" }> {
  const onDisk = (await fs.list("")).map((e) => e.name);
  return createBoard(fs, untitledName([...existing.map((b) => b.id), ...onDisk]), existing);
}

export type RenameResult = { ok: true; name: string } | { ok: false; error: "empty" | "exists" | "missing" };

/**
 * Renames a board folder. The new name may differ from the old one only in case; any other board
 * with that name (listed or on disk) refuses it. The same name again changes nothing.
 */
export async function renameBoard(fs: BoardFs, from: string, raw: string, existing: BoardRef[]): Promise<RenameResult> {
  const name = safeBoardName(raw);
  if (name === null) return { ok: false, error: "empty" };
  const onDisk = await fs.list("");
  if (!onDisk.some((e) => e.isDir && e.name === from)) return { ok: false, error: "missing" };
  if (name === from) return { ok: true, name };
  const others = [...existing.map((b) => b.id), ...onDisk.map((e) => e.name)].filter((n) => n !== from);
  if (others.some((n) => sameName(n, name))) return { ok: false, error: "exists" };
  await fs.renameBoard(from, name);
  return { ok: true, name };
}

/** What a board holds, for the delete confirmation: what is on its canvas by kind, and the files in the folder. */
export type BoardCounts = { cards: number; notes: number; comments: number; frames: number; drawings: number; pages: number; files: number };

export async function boardCounts(fs: BoardFs, name: string): Promise<BoardCounts> {
  const entries = await fs.list(name).catch(() => []);
  const files = entries.filter((e) => !e.isDir && !e.name.startsWith(".") && e.name !== BOARD_JSON && !e.name.endsWith(".bak")).length;
  const out: BoardCounts = { cards: 0, notes: 0, comments: 0, frames: 0, drawings: 0, pages: 0, files };
  const key = { media: "cards", memo: "notes", comment: "comments", frame: "frames", ink: "drawings", page: "pages" } as const;
  try {
    const text = await fs.readText(join(name, BOARD_JSON));
    const nodes = text === null ? null : (JSON.parse(text) as { nodes?: unknown }).nodes;
    if (Array.isArray(nodes)) {
      for (const n of nodes) {
        const type = (n as { type?: unknown } | null)?.type;
        if (typeof type === "string" && type in key) out[key[type as keyof typeof key]]++;
      }
    }
  } catch {
    // unreadable board.json: nothing counted on the canvas
  }
  return out;
}

/** The board to open once `deleted` is gone: the first of the rest (the list is newest first), or null. */
export function nextAfterDelete(boards: BoardRef[], deleted: string): string | null {
  return boards.find((b) => b.id !== deleted)?.id ?? null;
}

/**
 * After the open board `deleted` is in the Trash: opens the next board (making "Untitled" when none is
 * left) through `open`. Never throws: the trash already happened, so any failure here only means no
 * other board is open (`opened` false) and the caller shows "Not saved". `rest` is the board list, if read.
 */
export async function openNextAfterTrash(
  fs: BoardFs,
  deleted: string,
  open: (name: string) => Promise<boolean>,
): Promise<{ opened: boolean; rest: BoardRef[] | null }> {
  let rest: BoardRef[] | null = null;
  try {
    rest = await listBoards(fs);
    let next = nextAfterDelete(rest, deleted);
    if (next === null) {
      const made = await createBoard(fs, UNTITLED, rest);
      if (!made.ok) throw new Error(`could not create ${UNTITLED}: ${made.error}`);
      next = made.name;
    }
    return { opened: await open(next), rest };
  } catch (e) {
    console.error("could not open a board after the trash", e);
    return { opened: false, rest };
  }
}

/** Lets the open board's saves be switched off: once frozen, its autosave never writes to its (old) folder name again. */
export type SaveGuard = { freeze(): void; thaw(): void };

/**
 * Renames the board that is open. Order: folder must exist (else `missing`, nothing flushed) ->
 * pending save is flushed -> `guard.freeze()` -> rename -> `lastBoard` follows the new name.
 * Stays frozen after a successful rename (the caller thaws once the renamed board is open); a
 * refused or failed rename thaws at once.
 */
export async function renameOpenBoard(
  fs: BoardFs,
  flush: () => Promise<void>,
  guard: SaveGuard,
  from: string,
  raw: string,
  existing: BoardRef[],
): Promise<RenameResult> {
  // A save must not bring back a folder that was removed outside the app.
  if (!(await fs.list("")).some((e) => e.isDir && e.name === from)) return { ok: false, error: "missing" };
  // The same name again changes nothing, so nothing is frozen either.
  const same = safeBoardName(raw);
  if (same === from) return { ok: true, name: from };
  await flush();
  guard.freeze();
  try {
    const r = await renameBoard(fs, from, raw, existing);
    if (!r.ok) {
      guard.thaw();
      return r;
    }
    await fs.writeState({ ...(await fs.readState()), lastBoard: r.name });
    return r;
  } catch (e) {
    guard.thaw();
    throw e;
  }
}

/**
 * Moves the board that is open to the Trash. Order: pending save is flushed -> `guard.freeze()` ->
 * trash; says where the folder lies in the Trash (null: it was gone already). Stays frozen after a successful trash (the caller opens another board, which thaws); a
 * refused or failed trash (the folder still there) thaws at once and rethrows; a folder already gone stays frozen.
 */
export async function trashOpenBoard(fs: BoardFs, flush: () => Promise<void>, guard: SaveGuard, name: string): Promise<string | null> {
  await flush();
  guard.freeze();
  try {
    return await fs.trashBoard(name);
  } catch (e) {
    // A folder that is already gone counts as trashed: the board on screen must stay frozen.
    const gone = !(await fs.list("").catch(() => [{ name, isDir: true }])).some((x) => x.isDir && x.name === name);
    if (gone) return null;
    guard.thaw();
    throw e;
  }
}

/** Renames a board that is not open; `lastBoard` follows when it named the old folder. */
export async function renameOtherBoard(fs: BoardFs, from: string, raw: string, existing: BoardRef[]): Promise<RenameResult> {
  const r = await renameBoard(fs, from, raw, existing);
  if (r.ok && r.name !== from) {
    const state = await fs.readState();
    if (state.lastBoard === from) await fs.writeState({ ...state, lastBoard: r.name });
  }
  return r;
}

/**
 * First run (no `seeded` flag, no boards) seeds the demo board once. Opens `lastBoard` when its
 * folder exists, else the first listed board; with no boards at all, makes "Untitled".
 */
export async function startup(fs: BoardFs): Promise<{ boards: BoardRef[]; open: string }> {
  const state = await fs.readState();
  let boards = await listBoards(fs);
  if (!state.seeded) {
    if (boards.length === 0) {
      await seedDemo(fs);
      boards = await listBoards(fs);
    }
    await fs.writeState({ ...state, seeded: true });
  }
  if (boards.length === 0) {
    const made = await createBoard(fs, UNTITLED, boards);
    if (!made.ok) throw new Error(`could not create ${UNTITLED}: ${made.error}`);
    boards = await listBoards(fs);
    return { boards, open: made.name };
  }
  const last = state.lastBoard;
  const hit = last === undefined ? undefined : (boards.find((b) => b.id === last) ?? boards.find((b) => sameName(b.id, last)));
  return { boards, open: (hit ?? boards[0]).id };
}

/** Writes the demo board: preview images as originals (link: its thumb), md files and board.json. */
export async function seedDemo(fs: BoardFs): Promise<void> {
  const copies = new Map<string, string>([[DEMO_INBOX.file, DEMO_INBOX.url]]);
  for (const n of demoNodes) {
    if (n.type !== "media" || !n.data.src) continue;
    const target = n.data.kind === "Link" ? n.data.thumb : n.data.file;
    if (target) copies.set(target, n.data.src);
  }
  await Promise.all([...copies].map(([file, url]) => fs.copyUrl(url, join(DEMO_BOARD, file))));
  const added = today();
  const nodes = demoNodes.map((n) => (n.type === "media" && !n.data.added ? { ...n, data: { ...n.data, added } } : n));
  await saveBoard(fs, DEMO_BOARD, nodes, demoEdges, new Map());
}
