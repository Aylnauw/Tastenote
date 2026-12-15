import type { BoardNode, InboxItem, MediaData } from "../board/types";
import { boardText, buildBoard, HalfSaved, inboxOf, type LoadedBoard, pushBoard, readChanges, type Scan, scanBoard } from "./boards";
import { CHANGES_DIR, type ChangeRecord, type Kept, revertChange, textSum } from "./changes";
import { type BoardFile, mdName, showsPreview, takeMd, toFiles } from "./format";
import type { BoardFs } from "./fs";
import { savedFor } from "./savedFiles";
import { TRANSCRIPTS_DIR } from "./transcript";
import { restoreItem } from "./history";
import { type BoardState, type Holds, integrate, nextBase, viewOf } from "./live";
import { isObj, parseBoard, type RawBoard, same } from "./merge";
import { nfc } from "./text";

// The open board and its folder kept as one: saves go out, changes made by others come in.

/** What the user has under their hands: units of items (see live.ts). */
export type Held = { item: Holds };
/** Of a change: something is left to undo; nothing is; or only the `kept` items the user changed or built on since. */
export type Left = "yes" | "no" | { kept: number };
/** A board as a version of the history holds it. */
export type Old = { board: string | null; md: Map<string, string> };
/** "same": it already is so; "missing": the version has no such item, or an arrow's ends are gone; "closed": the board is not open any more. */
export type Restored = "done" | "same" | "broken" | "missing" | "closed";
export type Cards = (s: BoardState) => BoardState;
export type Screen = {
  /** What is on screen now, changes not saved yet included. */
  get(): BoardState;
  holds(): Held | null;
  /** While true nothing is read or written (the folder is being renamed or removed). */
  frozen(): boolean;
  /**
   * Puts an outside change on screen before it returns. `cards`: md and file values, no step of their
   * own; `board`: the board.json part, one undo step. False when the board is closed: nothing was shown.
   */
  apply(cards: Cards | null, board: Cards | null): boolean;
  /** Shows this state as one undo step. False when the board is closed. */
  replace(state: BoardState): boolean;
  /** Every loose file of the folder; the screen leaves out those its cards use. */
  inbox(items: InboxItem[]): void;
  /** The names in "Transcripts" changed. */
  transcripts(names: Set<string>): void;
  /** Claude's changes to this board, newest first; `fresh`: those that came in while it was open. */
  changes(all: ChangeRecord[], fresh: ChangeRecord[]): void;
};

/** What a save would write; equal text means there is nothing to save (selection, measuring). */
export const savedText = ({ nodes, edges }: BoardState): string => {
  const { board, md } = toFiles(nodes, edges);
  return JSON.stringify([board, [...md]]);
};

/** Per board, md texts a restore wrote over while their card was off the board. Outlives the open board, as its undo steps do. */
const DISPLACED = new WeakMap<BoardFs, Map<string, Map<string, { was: string | null; now: string }>>>();
function displacedOf(fs: BoardFs, name: string) {
  const boards = DISPLACED.get(fs) ?? new Map<string, Map<string, { was: string | null; now: string }>>();
  DISPLACED.set(fs, boards);
  const mds = boards.get(name) ?? new Map<string, { was: string | null; now: string }>();
  boards.set(name, mds);
  return mds;
}

export function createSync(fs: BoardFs, opened: LoadedBoard, screen: Screen) {
  const { name } = opened;
  // `base`: the board.json both the screen and the disk are known to hold. `known`: per md, the text last read or written.
  let { base, known, scan } = opened;
  let lastSaved = savedText(opened);
  let owed = false;
  let waiting = false;
  const displaced = displacedOf(fs, name);
  let undone = 0;
  // Null until read once: what is there then was done before the board was opened.
  let changes: ChangeRecord[] | null = null;

  async function takeChanges(): Promise<void> {
    const was = changes;
    const now = await readChanges(fs, name, was ?? []);
    if (screen.frozen() || now === was) return;
    changes = now;
    screen.changes(now, was ? now.filter((c) => !was.includes(c)) : []);
  }

  /** Shows what the folder holds now. Never writes. */
  async function readIn(): Promise<void> {
    // board.json first: whoever adds a card has put its file there before.
    const text = await fs.readText(`${name}/board.json`);
    await takeIn(text === null ? null : viewOf(text));
    await takeChanges();
  }

  // One thing at a time: a save reads the screen and `base` together, so a pull may never land between them.
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = (f: () => Promise<void>): Promise<void> => {
    const p = tail.then(f);
    tail = p.catch(() => {});
    return p;
  };

  /** Shows what the folder holds now. `disk`: its board.json, null when that cannot be used. */
  async function takeIn(disk: BoardFile | null): Promise<void> {
    const next = await scanBoard(fs, name, scan);
    if (screen.frozen() || (disk === null && next.files.size === 0)) return;
    const held = screen.holds();
    const md = new Map<string, string>();
    for (const [f, text] of next.md) {
      if (text !== known.get(f)) md.set(f, text);
    }
    const cards = cardChanges(md, known, scan, next, (f) => fs.fileUrl(`${name}/${f}`));
    const from = base;
    const board = disk && !same(from, disk) ? (s: BoardState) => integrate(s, from, disk, (f) => buildBoard(fs, name, f, next), held?.item) : null;
    if (cards || board) {
      const clean = savedText(screen.get()) === lastSaved;
      if (!screen.apply(cards, board)) return;
      if (clean) lastSaved = savedText(screen.get());
    }
    if (disk) base = held ? nextBase(from, disk, held.item) : disk;
    owed = disk !== null && !same(base, disk);
    known = new Map([...known, ...md]);
    const before = scan;
    scan = next;
    if (board || !sameFiles(before, next)) screen.inbox(inboxOf(fs, name, next));
    if (!same([...before.transcripts].sort(), [...next.transcripts].sort())) screen.transcripts(next.transcripts);
  }

  /** A restore undone: cards it brought are gone again, so the words it wrote over return to their md. */
  async function putBack(s: BoardState): Promise<void> {
    if (displaced.size === 0) return;
    const here = new Set(s.nodes.flatMap((n) => (n.type === "media" ? [mdName(n.data)] : [])));
    for (const [f, { was, now }] of displaced) {
      if (here.has(f)) continue;
      // Changed since by someone: theirs stays.
      if ((await fs.readText(`${name}/${f}`)) === now) {
        if (was === null) {
          // The restore made this md; with its card gone it would show in the Inbox as a link. Moved aside, never deleted.
          await fs.rename(`${name}/${f}`, `${name}/${CHANGES_DIR}/${Date.now().toString(36)}-${undone++}.undone`);
          known.delete(f);
        } else {
          await fs.writeText(`${name}/${f}`, was);
          known.set(f, was);
        }
      }
      displaced.delete(f);
    }
  }

  return {
    /** Writes what changed on screen, then shows what others had written meanwhile. */
    save: () =>
      inTurn(async () => {
        if (screen.frozen()) return;
        const s = screen.get();
        const text = savedText(s);
        if (text === lastSaved) return;
        await putBack(s);
        const r = await pushBoard(fs, name, s.nodes, s.edges, known, base).catch((e: unknown) => {
          if (!(e instanceof HalfSaved)) throw e;
          known = e.known;
          throw e.reason;
        });
        ({ known } = r);
        base = r.pushed;
        if (!r.error) lastSaved = text;
        // The save went through: not being able to show the rest now is no "Not saved". The next pull tries again.
        if (!same(r.pushed, r.disk)) await takeIn(r.disk).catch((e) => console.error("could not read the board again", e));
        if (r.error) throw r.error;
      }),
    /** Shows what changed in the folder. Never writes. */
    pull(): Promise<void> {
      if (waiting) return tail.then(() => {});
      waiting = true;
      return inTurn(async () => {
        waiting = false;
        if (!screen.frozen()) await readIn();
      });
    },
    /**
     * Brings back the board, or one item of it, as `old` has it: the words on disk become that
     * version's, byte for byte, and the screen follows in one undo step. Save first. Files are never
     * removed: what is on no card any more waits in the Inbox.
     */
    async restore(old: Old, item?: string): Promise<Restored> {
      let out: Restored = "closed";
      await inTurn(async () => {
        if (screen.frozen()) return;
        const was = old.board === null ? null : parseBoard(old.board);
        if (!was) return void (out = "broken");
        // What Claude wrote a moment ago comes on screen first: the undo of this restore goes back to it.
        await readIn();
        // Everything is read before anything is written.
        const rel = `${name}/board.json`;
        const cards = was.nodes.filter((n) => isObj(n) && n.type === "media" && typeof n.file === "string" && (item === undefined || n.id === item)) as { file: string }[];
        const mdOf = new Map([...old.md].map(([f, text]) => [nfc(f), text]));
        const mds: [string, string][] = [];
        const overwritten = new Map<string, string | null>();
        for (const f of new Set(cards.map((n) => (n.file.endsWith(".md") ? n.file : `${n.file}.md`)))) {
          const text = mdOf.get(nfc(f));
          const now = await fs.readText(`${name}/${f}`);
          if (text === undefined || text === now) continue;
          mds.push([f, text]);
          overwritten.set(f, now);
        }
        let disk = await fs.readText(rel);
        for (;;) {
          let next = old.board!;
          if (item !== undefined) {
            const now = disk === null ? null : parseBoard(disk);
            const r = now && restoreItem(now, was, item);
            if (!r) return void (out = "missing");
            next = r === now ? disk! : boardText(r);
          }
          if (next === disk && mds.length === 0) return void (out = "same");
          const s = await fs.swapText(rel, disk, next);
          disk = s.current;
          if (s.ok) break;
        }
        // A card that is not on the board now has no words on screen for an undo to bring back: kept here.
        const here = new Set(screen.get().nodes.flatMap((n) => (n.type === "media" ? [mdName(n.data)] : [])));
        for (const [f, text] of mds) {
          if (!here.has(f) && overwritten.has(f)) displaced.set(f, { was: overwritten.get(f) ?? null, now: text });
          await fs.writeText(`${name}/${f}`, text);
        }

        const next = await scanBoard(fs, name, scan);
        const b = buildBoard(fs, name, disk, next);
        if (!screen.replace({ nodes: b.nodes, edges: b.edges })) return;
        base = toFiles(b.nodes, b.edges).board;
        known = new Map([...known, ...next.md]);
        scan = next;
        owed = false;
        lastSaved = savedText(screen.get());
        screen.inbox(inboxOf(fs, name, next));
        out = "done";
      });
      return out;
    },
    /** A change came in for something the user was holding: pull again once it is let go. */
    owed: () => owed,
    /** For each of these changes, whether an undo would still take something back from `s`. */
    left(s: BoardState, recs: ChangeRecord[]): Left[] {
      const ours = toFiles(s.nodes, s.edges).board as unknown as RawBoard;
      const judged = judgedCards(s);
      return recs.map((r) => {
        // A record of files (a transcript): there is something to undo while one of them is there.
        if (r.files?.length) return r.files.some((f) => scan.transcripts.has(f.path.slice(TRANSCRIPTS_DIR.length + 1))) ? "yes" : "no";
        const { changed, kept } = revertChange(ours, r, changes ?? [], judged);
        return changed ? "yes" : kept.length > 0 ? { kept: kept.length } : "no";
      });
    },
    /**
     * Takes back the files one of Claude's changes made: each that is still as it was made moves into
     * the record's folder, one changed since stays.
     */
    async takeFiles(rec: ChangeRecord): Promise<{ changed: boolean; kept: Kept[] }> {
      let changed = false;
      const kept: Kept[] = [];
      await inTurn(async () => {
        if (screen.frozen()) return;
        for (const [i, f] of (rec.files ?? []).entries()) {
          const text = await fs.readText(`${name}/${f.path}`);
          if (text === null) continue;
          if (textSum(text) !== f.sum) kept.push({ id: f.path, why: "edited" });
          else {
            await fs.rename(`${name}/${f.path}`, `${name}/${CHANGES_DIR}/${rec.id}-${i}.undone`);
            changed = true;
          }
        }
        await readIn();
      });
      return { changed, kept };
    },
    /** `s` with one of Claude's changes taken back (revertChange): an edit like any other, saved and undone as one step. */
    revert(s: BoardState, rec: ChangeRecord): { state: BoardState; changed: boolean; kept: Kept[] } {
      const ours = toFiles(s.nodes, s.edges).board;
      const r = revertChange(ours as unknown as RawBoard, rec, changes ?? [], judgedCards(s));
      const target = r.changed ? viewOf(r.board) : null;
      return { changed: r.changed, kept: r.kept, state: target ? integrate(s, ours, target, (f) => buildBoard(fs, name, f, scan)) : s };
    },
  };
}
export type Sync = ReturnType<typeof createSync>;

/** Cards that carry something of the user's that board.json does not hold. */
const judgedCards = (s: BoardState) => new Set(s.nodes.flatMap((n) => (n.type === "media" && (n.data.pins?.length || n.data.verdict || n.data.reason?.trim() || n.data.note?.trim()) ? [n.id] : [])));

const sameFiles = (a: Scan, b: Scan) => same([...a.files].sort(), [...b.files].sort());

/** Card values for the md texts in `md` and for files that came, went or changed size between two scans; null when no card can tell. */
function cardChanges(md: Map<string, string>, known: Map<string, string>, old: Scan, next: Scan, url: (f: string) => string): Cards | null {
  const thumbOf = (f: string) => (f.endsWith(".png") ? f.slice(0, -4) : f);
  const moved = new Set([
    ...[...old.files, ...next.files].filter((f) => old.files.has(f) !== next.files.has(f) || old.sizes.get(f) !== next.sizes.get(f)),
    ...[...old.thumbs, ...next.thumbs].filter((f) => old.thumbs.has(f) !== next.thumbs.has(f)).map(thumbOf),
  ]);
  const resaved = !same([...old.saved].sort(), [...next.saved].sort());
  if (md.size === 0 && moved.size === 0 && !resaved) return null;
  const card = (d: MediaData): MediaData => {
    if (d.copying) return d;
    let out = d;
    const text = md.get(mdName(d));
    if (text !== undefined) out = takeMd(out, known.get(mdName(d)), text);
    if (moved.has(d.file) || (d.thumb && moved.has(d.thumb))) out = takeFile(out, old, next, url);
    if (resaved && out.kind === "Link") {
      const saved = savedFor(next.saved, out.file);
      if (!same(saved, out.saved)) {
        const { saved: _s, ...rest } = out;
        out = saved ? { ...rest, saved } : rest;
      }
    }
    return same(out, d) ? d : out;
  };
  return (s) => {
    let hit = false;
    const nodes = s.nodes.map((n): BoardNode => {
      if (n.type !== "media") return n;
      const data = card(n.data);
      if (data === n.data) return n;
      hit = true;
      return { ...n, data };
    });
    return hit ? { ...s, nodes } : s;
  };
}

/** Whether the original is there, its size, and a picture for a card that has none yet. */
function takeFile(d: MediaData, old: Scan, { files, sizes, thumbs }: Scan, url: (f: string) => string): MediaData {
  const { missing: _m, ...out } = d as MediaData;
  // Gone only if it was there: a new link card's picture can come before its md is saved.
  if (!files.has(d.file) && (old.files.has(d.file) || !thumbs.has(`${d.file}.png`))) return { ...out, missing: true };
  const bytes = d.kind === "Link" ? undefined : sizes.get(d.file);
  if (bytes) out.bytes = bytes;
  if (out.src === "") {
    if (d.kind === "Link" && thumbs.has(`${d.file}.png`)) {
      // A page's picture: the card takes its shape.
      out.src = url(`.thumbs/${d.file}.png`);
      out.fit = true;
    } else if (showsPreview(d)) out.src = thumbs.has(`${d.file}.png`) ? url(`.thumbs/${d.file}.png`) : "";
    else {
      const shown = d.kind === "Link" ? d.thumb : d.file;
      if (shown && files.has(shown)) out.src = url(shown);
    }
  }
  return out;
}
