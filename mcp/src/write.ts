import { AUDIO_AR } from "../../src/ingest/rules.js";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { linkMdName, today } from "../../src/ingest/rules.js";
import { CHANGES_DIR, type ChangeRecord, changeTitle, type ChangeTool, type ClaudeMark, entriesOf, isChangeId, KEEP_CHANGES, type Kept, type MadeFile, newestFirst, parseChange, revertChange, textSum } from "../../src/store/changes.js";
import { type Language, stringifyTranscript, TRANSCRIPTS_DIR } from "../../src/store/transcript.js";
import { stillExtra, stillName } from "../../src/store/still.js";
import { grabFrame } from "./still.js";
import { fromFiles, toFiles } from "../../src/store/format.js";
import { commitMessage, commitPending } from "../../src/store/history.js";
import type { BoardState } from "../../src/store/live.js";
import { mergeBoard, parseBoard, type Raw, type RawBoard, same, unitsOf, withUnit } from "../../src/store/merge.js";
import { parseMd, stringifyMd } from "../../src/store/md.js";
import { isPinsHeader } from "../../src/store/pins.js";
import { aspects, checkSource, copyHidden, sweepCopies, DEFAULT_AR, freeName, type Source, take, takenNames } from "./files.js";
import { answerThread, startThread } from "./comments.js";
import { openRepo, withRepoLock } from "./git.js";
import { type AddedFile, addItems, fileItems, type KeptField, type Placed, removeItems, updateItems } from "./items.js";
import { readOpt, withBoardLock, writeAtomic } from "./lock.js";
import { boardPage } from "./wiki.js";
import { boardDirs, mediaFile, onBoardRead, openBoardDir, RefsError, rootDir } from "./refs.js";
import { transcribe } from "./speech.js";
import type { AddItem, UpdateItem } from "./schema.js";
import { fold, nfc } from "../../src/store/text.js";

// Everything the server writes. One tool call is one change: its record goes to
// "<board>/.changes/<id>.json" first, then board.json is replaced, both under the board's lock.
// A call that fails leaves the folder as it was.

const boardText = (b: unknown) => `${JSON.stringify(b, null, 2)}\n`;
const stateOf = (board: RawBoard): BoardState => {
  const { nodes, edges } = fromFiles({ board, md: new Map(), files: new Set(), fileUrl: () => "" });
  return { nodes, edges };
};

// ---------- what Claude has seen ----------

/** Per board folder: its items as Claude last read or wrote them. Tells the user's newer edits from Claude's own. */
const seen = new Map<string, Map<string, Raw>>();
onBoardRead((dir, board) => seen.set(dir, fileItems(stateOf(board))));

export type UserChanged = { added: string[]; changed: string[]; removed: string[] };
const bare = ({ claude: _c, ...item }: Raw) => item;

/** What is different from what Claude last saw, so it can read the board again. */
function userChanged(dir: string, now: Map<string, Raw>): UserChanged | undefined {
  const was = seen.get(dir);
  if (!was) return undefined;
  const out: UserChanged = {
    added: [...now.keys()].filter((id) => !was.has(id)),
    changed: [...now].filter(([id, x]) => was.has(id) && !same(bare(was.get(id)!), bare(x))).map(([id]) => id),
    removed: [...was.keys()].filter((id) => !now.has(id)),
  };
  return out.added.length + out.changed.length + out.removed.length > 0 ? out : undefined;
}

// ---------- history ----------

/** What one write adds to the history. `paths`: inside the root. */
type Commit = { board: string; text: string; paths: string[]; isNew?: boolean };

/** "added 5 notes", from a record. */
const did = (rec: ChangeRecord) => changeTitle(rec).replace(/^Claude /, "");
const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);

const unrecorded = (e: unknown) => console.error("history: not recorded:", e instanceof Error ? e.message : e);

/**
 * Runs a write on board folder `dir` (null: it is not made yet) under its lock, with the history
 * around it: what the user changed is committed first, on its own, then what the write made, as
 * Claude. All under the board's lock too, so a save of the app's never lands between and is taken
 * for Claude's. The history never fails a write, and the write runs once.
 */
async function withHistory<T>(dir: string | null, f: () => Promise<{ out: T; commit?: Commit }>): Promise<T> {
  const locked = <R>(g: () => Promise<R>) => (dir === null ? g() : withBoardLock(dir, g));
  const root = await fs.realpath(rootDir()).catch(() => null);
  const repo = root && (await openRepo(root).catch(() => null));
  if (!root || !repo) return locked(async () => (await f()).out);
  let ran = false;
  try {
    // The history's lock first, then the board's: the same order everywhere.
    return await withRepoLock(root, () =>
      locked(async () => {
        await commitPending(repo).catch(unrecorded);
        ran = true;
        const { out, commit } = await f();
        if (commit) {
          try {
            await repo.stage();
            await repo.commit(commit.paths, commitMessage(commit.text, commit.board, { isNew: commit.isNew }), "claude");
          } catch (e) {
            unrecorded(e);
          }
        }
        return out;
      }),
    );
  } catch (e) {
    if (ran) throw e;
    unrecorded(e);
    return locked(async () => (await f()).out);
  }
}

/** A board folder's name, as history paths begin; null for one that is a link to elsewhere. */
async function folderOf(dir: string): Promise<string | null> {
  const name = relative(await fs.realpath(rootDir()), dir);
  return name === "" || name.includes(sep) || name.startsWith("..") ? null : name;
}

// ---------- records ----------

async function noLink(path: string): Promise<void> {
  const st = await fs.lstat(path).catch(() => null);
  if (st?.isSymbolicLink()) throw new RefsError(`${path} is a symlink; Tastenote does not write through it`);
}

async function readRecords(dir: string): Promise<ChangeRecord[]> {
  const from = join(dir, CHANGES_DIR);
  await noLink(from);
  const names = await fs.readdir(from).catch(() => [] as string[]);
  const all = await Promise.all(
    names.filter((n) => n.endsWith(".json") && isChangeId(n.slice(0, -5))).map(async (n) => {
      const c = parseChange((await readOpt(join(from, n)).catch(() => null)) ?? "");
      return c?.id === n.slice(0, -5) ? c : null;
    }),
  );
  return all.filter((c) => c !== null).sort(newestFirst);
}

function newMark(records: ChangeRecord[]): ClaudeMark & { made: true } {
  // Records are ordered by time, so two in one millisecond (or a clock set back) still keep their order.
  const last = records[0] ? Date.parse(records[0].at) : 0;
  const now = new Date(Math.max(Date.now(), last + 1));
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return { made: true, change: `${stamp}-${randomBytes(3).toString("hex")}`, at: now.toISOString() };
}

async function readBoard(dir: string): Promise<{ text: string | null; board: RawBoard }> {
  const path = join(dir, "board.json");
  await noLink(path);
  const text = await readOpt(path);
  const board = text === null ? ({ version: 1, nodes: [], edges: [] } as RawBoard) : parseBoard(text);
  if (!board) throw new RefsError("board.json of this board is broken; open it in Tastenote first");
  return { text, board };
}

/** Files made for this call, taken away again when it fails. */
type Made = string[];
type Ctx = { dir: string; state: BoardState; records: ChangeRecord[]; mark: ClaudeMark & { made: true }; made: Made };

/**
 * Runs `f` on the board as it is now, under its lock, and writes the result as one change.
 * `f` returns the new state; what the app cannot read in board.json stays as it is (mergeBoard).
 */
async function changeBoard<T>(dir: string, tool: ChangeTool, f: (c: Ctx) => Promise<{ state: BoardState; out: T; told?: Told[] }>, message?: string): Promise<T & { change: string | null; userChanged?: UserChanged }> {
  const folder = await folderOf(dir);
  type Done = { out: T & { change: string | null; userChanged?: UserChanged }; commit?: Commit };
  return withHistory(dir, async (): Promise<Done> => {
    const { text, board } = await readBoard(dir);
    await sweepCopies(dir);
    const records = await readRecords(dir);
    const state = stateOf(board);
    const before = fileItems(state);
    const mark = newMark(records);
    const made: Made = [];
    const record = join(dir, CHANGES_DIR, `${mark.change}.json`);
    try {
      const { state: next, out, told: learnt } = await f({ dir, state, records, mark, made });
      const view = (s: BoardState) => toFiles(s.nodes, s.edges).board as unknown as RawBoard;
      const merged = mergeBoard(view(state), view(next), board);
      const changed = userChanged(dir, before);
      const told = changed ? { userChanged: changed } : {};
      if (!merged.changed) {
        rememberSeen(dir, before, before, [], learnt);
        return { out: { ...out, change: null, ...told } };
      }
      const rec: ChangeRecord = { version: 1, id: mark.change, at: mark.at, tool, items: entriesOf(board, merged.board) };
      // Not recursive: a board renamed or deleted meanwhile must not come back as an empty folder.
      await fs.mkdir(join(dir, CHANGES_DIR)).catch((e: { code?: string }) => {
        if (e.code !== "EEXIST") throw e;
      });
      made.push(record);
      await writeAtomic(record, `${JSON.stringify(rec)}\n`);
      await replaceBoard(dir, text, merged.board);
      rememberSeen(dir, before, fileItems(stateOf(merged.board)), rec.items.map((e) => e.id), learnt);
      await prune(dir, [rec, ...records]);
      const commit = folder
        ? { board: folder, text: message ?? sentence(did(rec)), paths: ["board.json", ...made.map((p) => relative(dir, p))].map((p) => `${folder}/${p}`) }
        : undefined;
      return { out: { ...out, change: mark.change, ...told }, commit };
    } catch (e) {
      await Promise.all(made.map((p) => fs.rm(p, { force: true })));
      throw e;
    }
  });
}

async function replaceBoard(dir: string, text: string | null, board: RawBoard) {
  const path = join(dir, "board.json");
  // The lock keeps the app and other servers out, not an editor: never write over what was not read.
  if ((await readOpt(path)) !== text) throw new RefsError("the board changed while this was being written; nothing was changed, try again");
  await writeAtomic(path, boardText(board));
}

/** A part of an item (unitsOf) whose value Claude was told in an answer. */
export type Told = { id: string; unit: string };

/** Claude knows what it just wrote and what it was told. The user's other changes stay unread. */
function rememberSeen(dir: string, before: Map<string, Raw>, now: Map<string, Raw>, ids: string[], told: Told[] = []) {
  const was = seen.get(dir) ?? new Map<string, Raw>();
  const learn = (id: string, units: Iterable<string>) => {
    let x = was.get(id);
    const n = now.get(id);
    if (!x || !n) return;
    for (const u of units) x = withUnit(x, u, unitsOf(n).get(u) ?? null);
    was.set(id, x);
  };
  for (const id of ids) {
    const [b, n] = [before.get(id), now.get(id)];
    if (!n) was.delete(id);
    else if (!b) was.set(id, n);
    else {
      const [ub, un] = [unitsOf(b), unitsOf(n)];
      learn(id, [...new Set([...ub.keys(), ...un.keys()])].filter((u) => !same(ub.get(u), un.get(u))));
    }
  }
  for (const t of told) learn(t.id, [t.unit]);
  seen.set(dir, was);
}

/** Cards of Claude's the user pinned or gave a verdict, reason or note: those are in the card's md. One that cannot be read counts too. */
async function judgedCards(dir: string, s: BoardState): Promise<Set<string>> {
  const out = new Set<string>();
  await Promise.all(
    s.nodes.map(async (n) => {
      if (n.type !== "media" || !n.data.claude?.made) return;
      const f = n.data.file;
      try {
        const text = await readOpt(join(dir, f.endsWith(".md") ? f : `${f}.md`));
        if (text === null) return;
        const { front, body } = parseMd(text);
        // A pins block the app cannot read is still the user's writing.
        const pinned = front.pins?.length || (front.extra ?? []).some((l, i, all) => isPinsHeader(l) && /^[ \t-]/.test(all[i + 1] ?? ""));
        if (front.verdict || front.reason?.trim() || pinned || body.trim()) out.add(n.id);
      } catch {
        out.add(n.id);
      }
    }),
  );
  return out;
}

async function prune(dir: string, records: ChangeRecord[]) {
  for (const r of records.slice(KEEP_CHANGES)) await fs.rm(join(dir, CHANGES_DIR, `${r.id}.json`), { force: true }).catch(() => {});
}

// ---------- tools ----------

export async function createBoard(name: string, message?: string): Promise<{ board: string }> {
  return withHistory(null, async () => ({ out: await makeBoard(name), commit: { board: name, text: message ?? "Created the board", paths: [`${name}/board.json`], isNew: true } }));
}

async function makeBoard(name: string): Promise<{ board: string }> {
  // Control characters would make a folder nobody can type.
  if (name.trim() !== name || name === "" || [...name].length > 100 || /[/\\:\p{Cc}]/u.test(name) || name.startsWith(".")) {
    throw new RefsError(`${JSON.stringify(name)} cannot be a board name: 1 to 100 characters, no "/", "\\" or ":", no leading "." and no space at either end`);
  }
  const root = await fs.realpath(rootDir()).catch(() => {
    throw new RefsError(`cannot open the References folder: ${rootDir()}`);
  });
  if ((await fs.readdir(root)).some((e) => fold(e) === fold(name))) throw new RefsError(`there is already a board or file named "${name}"`);
  const dir = join(root, name);
  // Made whole under a hidden name first: a half-made board would show in the app.
  const tmp = join(root, `.new-${randomBytes(6).toString("hex")}`);
  await fs.mkdir(tmp);
  try {
    await fs.writeFile(join(tmp, "board.json"), boardText({ version: 1, nodes: [], edges: [] }), { flag: "wx" });
    await fs.mkdir(dir); // fails when someone else just made it; rename replaces an empty folder
    await fs.rename(tmp, dir);
  } catch (e) {
    await fs.rm(tmp, { recursive: true, force: true });
    if ((e as { code?: string }).code === "EEXIST") throw new RefsError(`there is already a board named "${name}"`);
    throw e;
  }
  seen.set(await fs.realpath(dir), new Map());
  return { board: name };
}

/** Gives a hidden copy its name; fails rather than replace a file that just came. */
async function placeNew(tmp: string, path: string) {
  try {
    await fs.link(tmp, path);
  } catch (e) {
    // A disk without hard links (exFAT).
    if (!["EPERM", "ENOTSUP", "EOPNOTSUPP"].includes((e as { code?: string }).code ?? "")) throw e;
    if (await fs.lstat(path).catch(() => null)) throw new RefsError(`${path} already exists`);
    await fs.rename(tmp, path);
  }
}

type Ready = { source?: Source; tmp?: string; ar: number };

export async function addToBoard(board: string, given: AddItem[], message?: string): Promise<{ change: string | null; items: Placed[]; userChanged?: UserChanged }> {
  const dir = await openBoardDir(board);
  // A page is kept on a board by its path as the wiki lists it.
  const items = await Promise.all(given.map(async (it): Promise<AddItem> => (it.type === "page" ? { ...it, page: await boardPage(it.page) } : it)));
  // Everything slow happens before the lock: checks, measuring, copying to a hidden name.
  const ready: Ready[] = await Promise.all(items.map(async (it, i) => (it.type === "file" ? { source: await checkSource(it.path, `items[${i}]`), ar: DEFAULT_AR } : { ar: DEFAULT_AR })));
  const shape = await aspects([...new Set(ready.flatMap((r) => (r.source && r.source.kind !== "Video" && r.source.kind !== "Audio" ? [r.source.real] : [])))]);
  const added = today();
  // A trial run with stand-in names, so a bad item is refused before a large file is copied.
  const { board: now } = await readBoard(dir);
  const ar = (r: Ready) => (r.source?.kind === "Audio" ? AUDIO_AR : (shape.get(r.source?.real ?? "") ?? r.ar));
  const trial = { made: true, change: "", at: "" } as const;
  addItems(stateOf(now), items, trial, added, (i) => ({ file: ready[i].source?.name ?? "link.md", kind: ready[i].source?.kind ?? "Link", ar: ar(ready[i]) }));
  try {
    for (const r of ready) if (r.source) r.tmp = await copyHidden(r.source.real, dir);
    return await changeBoard(dir, "add_items", async (c) => {
      const taken = await takenNames(dir);
      // A card's file may be missing on disk; its name is not free all the same.
      for (const n of c.state.nodes) if (n.type === "media") take(taken, n.data.file);
      const files = new Map<number, AddedFile>();
      items.forEach((it, i) => {
        if (it.type !== "file" && it.type !== "link") return;
        const r = ready[i];
        let name: string;
        if (it.type === "link") {
          const base = linkMdName(it.url, new Set());
          name = base;
          for (let n = 2; taken.has(fold(name)); n++) name = base.replace(/\.md$/, `-${n}.md`);
        } else name = freeName(r.source!.name, taken);
        take(taken, name);
        if (it.type === "file") take(taken, `${name}.md`);
        files.set(i, { file: name, kind: r.source?.kind ?? "Link", ar: ar(r) });
      });
      const { state, placed } = addItems(c.state, items, c.mark, added, (i) => files.get(i)!);
      for (const [i, f] of files) {
        const it = items[i] as Extract<AddItem, { type: "file" | "link" }>;
        const source = it.type === "link" ? it.url : it.source;
        const path = join(dir, f.file);
        if (it.type === "file") {
          await placeNew(ready[i].tmp!, path);
          c.made.push(path);
        }
        const md = it.type === "link" ? path : `${path}.md`;
        await fs.writeFile(md, stringifyMd({ kind: f.kind, ...(source ? { source } : {}), added }, ""), { flag: "wx" });
        c.made.push(md);
      }
      return { state, out: { items: placed } };
    }, message);
  } finally {
    await Promise.all(ready.map((r) => (r.tmp ? fs.rm(r.tmp, { force: true }) : null)));
  }
}

export async function updateOnBoard(board: string, items: UpdateItem[], message?: string): Promise<{ change: string | null; updated: string[]; kept: KeptField[]; userChanged?: UserChanged }> {
  const dir = await openBoardDir(board);
  const was = seen.get(dir);
  if (!was) throw new RefsError("call get_board first, so your changes are made on what the board holds now");
  return changeBoard(dir, "update_items", async (c) => {
    const { state, kept, updated, told } = updateItems(c.state, items, c.mark, was);
    return { state, out: { updated, kept }, told };
  }, message);
}

export async function removeFromBoard(board: string, ids: string[], message?: string): Promise<{ change: string | null; removed: string[]; userChanged?: UserChanged }> {
  const dir = await openBoardDir(board);
  return changeBoard(dir, "remove_items", async (c) => {
    const before = fileItems(c.state);
    const state = removeItems(c.state, ids, c.records, await judgedCards(c.dir, c.state));
    const left = fileItems(state);
    return { state, out: { removed: [...before.keys()].filter((id) => !left.has(id)) } };
  }, message);
}

export async function addComment(board: string, where: { on?: string; at?: { x: number; y: number } }, text: string, message?: string): Promise<{ change: string | null; id: string; userChanged?: UserChanged }> {
  const dir = await openBoardDir(board);
  return changeBoard(dir, "add_comment", async (c) => {
    const { state, id } = startThread(c.state, where, text, c.mark);
    return { state, out: { id } };
  }, message);
}

export async function replyComment(board: string, comment: string, text: string, message?: string): Promise<{ change: string | null; reply: string; userChanged?: UserChanged }> {
  const dir = await openBoardDir(board);
  return changeBoard(dir, "reply_comment", async (c) => {
    const { state, reply } = answerThread(c.state, comment, text, c.mark);
    return { state, out: { reply } };
  }, message);
}

/**
 * Saves the frame at `time` of a video card as a picture card beside it, joined by an arrow: a
 * change of Claude's. The video is only read.
 */
export async function saveFrame(board: string, file: string, time: number, message?: string, signal?: AbortSignal): Promise<{ change: string | null; items: Placed[]; userChanged?: UserChanged }> {
  const dir = await openBoardDir(board);
  const { card, real } = await mediaFile(board, file);
  if (card.kind !== "Video") throw new RefsError(`card "${card.file}" is not a video`);
  // Slow, and before the lock. The hidden name is swept if the server dies half-way.
  const tmp = join(dir, `.mcp-copy-${process.pid}-${randomBytes(4).toString("hex")}.tmp`);
  try {
    await grabFrame(real, time, tmp, signal);
    const ar = (await aspects([tmp])).get(tmp) ?? DEFAULT_AR;
    return await changeBoard(dir, "save_frame", async (c) => {
      const video = c.state.nodes.find((n) => n.type === "media" && n.data.file === card.file);
      if (!video || video.type !== "media") throw new RefsError(`"${card.file}" is not on this board; add it first`);
      const taken = await takenNames(dir);
      for (const n of c.state.nodes) if (n.type === "media") take(taken, n.data.file);
      const name = freeName(stillName(card.file, time), taken);
      const source = card.source ?? undefined;
      const added = today();
      const md = stringifyMd({ kind: "Image", ...(source ? { source } : {}), added, extra: stillExtra(card.file, time) }, "");
      const items: AddItem[] = [
        { type: "file", path: name, ref: "frame", beside: video.id, side: "right", ...(source ? { source } : {}) },
        { type: "arrow", from: video.id, to: "frame" },
      ];
      const { state, placed } = addItems(c.state, items, c.mark, added, () => ({ file: name, kind: "Image", ar, mdText: md }));
      const path = join(dir, name);
      await placeNew(tmp, path);
      c.made.push(path);
      await fs.writeFile(`${path}.md`, md, { flag: "wx" });
      c.made.push(`${path}.md`);
      return { state, out: { items: placed } };
    }, message);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

/** The name after the newest of a card's transcripts, so that the new one is the newest. */
function nextName(names: string[], file: string): string {
  const stem = nfc(file);
  let last = 0;
  for (const name of names) {
    const m = /^(.*?)(?: \(([1-9]\d*)\))?\.md$/s.exec(name);
    if (m && nfc(m[1]) === stem) last = Math.max(last, m[2] ? Number(m[2]) : 1);
  }
  return last === 0 ? `${file}.md` : `${file} (${last + 1}).md`;
}

/** Writes down what is said in a video or sound card, as a change of Claude's. An earlier transcript stays. */
export async function makeTranscript(board: string, file: string, language: Language, message?: string, signal?: AbortSignal): Promise<{ change: string; transcript: string; language: Language; lines: number }> {
  const dir = await openBoardDir(board);
  const { card, real } = await mediaFile(board, file);
  // Slow, and before the lock.
  const lines = await transcribe(real, language, signal);
  const folder = await folderOf(dir);
  return withHistory(dir, async () => {
    // The board may have gone while the speech was read: it is not made again.
    if ((await fs.stat(dir).catch(() => null))?.isDirectory() !== true) throw new RefsError("the board is not there any more");
    const to = join(dir, TRANSCRIPTS_DIR);
    await noLink(to);
    await fs.mkdir(to).catch((e: { code?: string }) => {
      if (e.code !== "EEXIST") throw e;
    });
    const records = await readRecords(dir);
    const mark = newMark(records);
    const text = stringifyTranscript({ of: card.file, language, made: today(), by: "claude", lines });
    let name = "";
    for (let tries = 0; ; tries++) {
      name = nextName(await fs.readdir(to), card.file);
      try {
        await fs.writeFile(join(to, name), text, { flag: "wx" });
        break;
      } catch (e) {
        if ((e as { code?: string }).code !== "EEXIST" || tries > 5) throw e;
      }
    }
    const made: MadeFile = { path: `${TRANSCRIPTS_DIR}/${name}`, sum: textSum(text) };
    const rec: ChangeRecord = { version: 1, id: mark.change, at: mark.at, tool: "make_transcript", items: [], files: [made] };
    const record = join(dir, CHANGES_DIR, `${mark.change}.json`);
    try {
      await fs.mkdir(join(dir, CHANGES_DIR)).catch((e: { code?: string }) => {
        if (e.code !== "EEXIST") throw e;
      });
      await writeAtomic(record, `${JSON.stringify(rec)}\n`);
    } catch (e) {
      await fs.rm(join(to, name), { force: true });
      throw e;
    }
    await prune(dir, [rec, ...records]);
    const commit = folder ? { board: folder, text: message ?? "Made a transcript", paths: [made.path, `${CHANGES_DIR}/${mark.change}.json`].map((p) => `${folder}/${p}`) } : undefined;
    return { out: { change: mark.change, transcript: join(to, name), language, lines: lines.length }, commit };
  });
}

/**
 * Takes a change's files away, into the hidden changes folder: nothing is deleted. One that is no
 * longer as it was made stays.
 */
async function takeAway(dir: string, rec: ChangeRecord): Promise<{ gone: string[]; kept: Kept[] }> {
  const gone: string[] = [];
  const kept: Kept[] = [];
  for (const [i, f] of (rec.files ?? []).entries()) {
    const path = join(dir, f.path);
    await noLink(path);
    await noLink(join(dir, TRANSCRIPTS_DIR));
    const text = await readOpt(path);
    if (text === null) continue;
    if (textSum(text) !== f.sum) kept.push({ id: f.path, why: "edited" });
    else {
      await fs.rename(path, join(dir, CHANGES_DIR, `${rec.id}-${i}.undone`));
      gone.push(f.path);
    }
  }
  return { gone, kept };
}

export async function undoChange(change: string, message?: string): Promise<{ change: string; board: string; undone: boolean; kept: Kept[] }> {
  if (!isChangeId(change)) throw new RefsError(`${JSON.stringify(change)} is not a change id`);
  for (const { name, dir } of await boardDirs()) {
    const path = join(dir, CHANGES_DIR, `${change}.json`);
    if ((await fs.lstat(path).catch(() => null)) === null) continue;
    const folder = await folderOf(dir);
    return withHistory(dir, async () => {
      const records = await readRecords(dir);
      const rec = records.find((r) => r.id === change);
      if (!rec) throw new RefsError(`the record of change ${change} cannot be read`);
      const { text, board } = await readBoard(dir);
      const before = fileItems(stateOf(board));
      const r = revertChange(board, rec, records, await judgedCards(dir, stateOf(board)));
      if (r.changed) {
        await replaceBoard(dir, text, r.board);
        rememberSeen(dir, before, fileItems(stateOf(r.board)), rec.items.map((e) => e.id));
      }
      const files = await takeAway(dir, rec);
      const undone = r.changed || files.gone.length > 0;
      const paths = [...(r.changed ? ["board.json"] : []), ...files.gone];
      const commit = undone && folder ? { board: folder, text: message ?? `Undid: ${did(rec)}`, paths: paths.map((p) => `${folder}/${p}`) } : undefined;
      return { out: { change, board: name, undone, kept: [...r.kept, ...files.kept] }, commit };
    });
  }
  throw new RefsError(`no change ${change} on any board (only the last ${KEEP_CHANGES} of a board are kept)`);
}
