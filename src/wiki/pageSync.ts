import { type Conflict, keepEndings, lineChanges, merge3 } from "../store/textMerge";
import type { WikiFs } from "../store/wikiFs";

/** Words of the user's that were on disk and that an old copy of the page, written by another program, took off it. */
export type Lost = {
  lines: string[];
  /** The page as the other program wrote it. */
  now: string;
  /** The page before that. */
  was: string;
  /** `current` with those words back in their place, and everything else as it is. */
  putBack(current: string): string;
};
/** What outlives a visit to the page: an old copy may be written while it is closed. Filled in by the sync. */
export type Memory = { base?: string; mine?: Set<string>; earlier?: string[] };

type Deps = {
  path: string;
  /** The page's text as it was read for the editor. */
  base: string;
  fs: Pick<WikiFs, "read" | "swap" | "keep">;
  /** The editor's text, with "\n" newlines. */
  get(): string;
  /** Puts an outside change into the editor. */
  apply(text: string): void;
  /** A syllable is being composed: changing the text now would break it. */
  busy(): boolean;
  /** Lines both sides changed: the user's are in the page. */
  onConflict(conflicts: Conflict[]): void;
  onLost(lost: Lost): void;
  memory?: Memory;
};

export type PageSync = {
  /** Writes what was typed, merged with what others wrote. `leaving`: do not wait for a composition. */
  save(leaving?: boolean): Promise<void>;
  /** Takes in what is on disk now. */
  check(): Promise<void>;
  /** Whether something typed is not on disk yet. */
  pending(): boolean;
};

export const plain = (s: string) => s.replace(/\r\n?/g, "\n");
/** Another program may keep writing; after this many tries the save fails and is tried again later. */
const TRIES = 20;

/** Texts of the page remembered to tell an old copy by: the first and the latest. */
const EARLIER = 40;

/** How many letters differ between two texts. */
function distance(a: string, b: string): number {
  let sum = 0;
  for (const c of lineChanges(a, b)) {
    const old = a.slice(c.from, c.to);
    const most = Math.min(old.length, c.insert.length);
    let head = 0;
    while (head < most && old[head] === c.insert[head]) head++;
    let tail = 0;
    while (tail < most - head && old[old.length - 1 - tail] === c.insert[c.insert.length - 1 - tail]) tail++;
    sum += old.length + c.insert.length - 2 * (head + tail);
  }
  return sum;
}

/** One open page: saves and outside changes in turn, so neither sees the other half done. */
export function createPageSync({ path, base: first, fs, get, apply, busy, onConflict, onLost, memory = {} }: Deps): PageSync {
  let base = first;
  /** What has to be kept outside the wiki before anything is written over it. */
  const unkept: string[] = [];
  const keep = async () => {
    while (unkept.length > 0) {
      await fs.keep(path, unkept[0]);
      unkept.shift();
    }
  };
  /** Lines the user wrote here that reached the disk. */
  const mineOnDisk = (memory.mine ??= new Set<string>());
  const earlier = (memory.earlier ??= []);
  const onDisk = (text: string) => {
    if (!earlier.includes(plain(text))) earlier.push(plain(text));
    if (earlier.length > EARLIER) earlier.splice(1, 1);
    memory.base = base = text;
  };
  /**
   * The page read `was`, now it reads `now`; the editor held `mine` and goes on with `left`. Lines of
   * the user's that this took away are kept outside the wiki. They are also told of when `now` is closer to an
   * older text than to `was`: then a program wrote back an old copy, and did not edit these lines.
   */
  const missed = (was: string, now: string, mine: string, left: string) => {
    const held = new Set(mine.split("\n"));
    const still = new Set(left.split("\n"));
    const gone = [...new Set(plain(was).split("\n"))].filter((l) => mineOnDisk.has(l) && held.has(l) && !still.has(l));
    for (const l of mineOnDisk) if (!still.has(l)) mineOnDisk.delete(l);
    if (gone.length === 0) return;
    unkept.push(was);
    const [before, after] = [plain(was), plain(now)];
    let old = { text: "", far: distance(before, after) + 1 };
    for (const text of earlier) {
      const far = text === before ? Infinity : distance(text, after);
      if (far < old.far) old = { text, far };
    }
    if (old.far > distance(before, after)) return;
    const back = merge3(old.text, before, after).text;
    onLost({ lines: gone, now, was, putBack: (current) => merge3(after, current, back).text });
  };
  const last = memory.base;
  onDisk(first);
  if (last !== undefined && last !== first) missed(last, first, plain(last), plain(first));
  let turn: Promise<unknown> = Promise.resolve();
  const queued = <T>(f: () => Promise<T>): Promise<T> => {
    const run = turn.then(f, f);
    turn = run.catch(() => {});
    return run;
  };

  /** `disk` into the editor. False when it has to wait. Runs in one go: nothing is typed in between. */
  const take = (disk: string, leaving: boolean): boolean => {
    const [was, mine, theirs] = [plain(base), get(), plain(disk)];
    const m = mine === was ? { text: theirs, conflicts: [] } : merge3(was, mine, theirs);
    if (m.text !== mine) {
      if (busy() && !leaving) return false;
      apply(m.text);
    }
    missed(base, disk, mine, m.text);
    onDisk(disk);
    if (m.conflicts.length > 0) {
      onConflict(m.conflicts);
      unkept.push(disk);
    }
    return true;
  };

  return {
    pending: () => get() !== plain(base),
    save: (leaving = false) =>
      queued(async () => {
        // A page gone from the disk is made again from what the user has: their words come first.
        let expected: string | null = base;
        for (let i = 0; i < TRIES; i++) {
          if (get() === plain(base) && expected !== null) return;
          await keep();
          const next = keepEndings(base, get());
          const r = await fs.swap(path, expected, next);
          if (r.ok) {
            for (const c of lineChanges(plain(base), plain(next))) for (const l of c.insert.split("\n")) if (l.trim() !== "") mineOnDisk.add(l);
            onDisk(next);
            expected = base;
          } else if (r.current === null) expected = null;
          else {
            if (!take(r.current, leaving)) return;
            expected = base;
          }
        }
        throw new Error("the page keeps changing on disk");
      }),
    check: () =>
      queued(async () => {
        const disk = await fs.read(path);
        if (disk !== null && disk !== base) take(disk, false);
        await keep();
      }),
  };
}
