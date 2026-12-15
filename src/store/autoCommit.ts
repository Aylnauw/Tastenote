import type { BoardFs } from "./fs";
import { commitPending } from "./history";

/** Puts what changed on the boards into the history, as the user's; nothing to do while history is off. */
export async function commitUserChanges(fs: BoardFs): Promise<void> {
  const h = await fs.history();
  if (h.state === "on") await h.locked((repo) => commitPending(repo));
}

/** `fs` that says so whenever it changed a board. */
export function touching(fs: BoardFs, touched: () => void): BoardFs {
  const after = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A) => {
    const r = await f(...a);
    touched();
    return r;
  };
  return {
    ...fs,
    writeText: after(fs.writeText),
    renameBoard: after(fs.renameBoard),
    trashBoard: after(fs.trashBoard),
    untrashBoard: after(fs.untrashBoard),
    async swapText(rel, expected, next) {
      const r = await fs.swapText(rel, expected, next);
      if (r.ok && expected !== next) touched();
      return r;
    },
  };
}

type Timers = { set: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>; clear: (t: ReturnType<typeof setTimeout>) => void };
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) };

/** When the user's edits go into the history: after 5 quiet minutes, or `now` (leaving a board, quitting). */
export function createAutoCommit(commit: () => Promise<unknown>, idleMs = 300_000, timers: Timers = realTimers) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tail: Promise<void> = Promise.resolve();
  const cancel = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  /** Resolves when done, failed or not: history never holds anything else up. */
  const now = (): Promise<void> => {
    cancel();
    tail = tail.then(async () => {
      try {
        await commit();
      } catch (e) {
        console.error("could not add to the history", e);
      }
    });
    return tail;
  };
  return {
    touched() {
      cancel();
      timer = timers.set(() => void now(), idleMs);
    },
    now,
    cancel,
  };
}
export type AutoCommit = ReturnType<typeof createAutoCommit>;
