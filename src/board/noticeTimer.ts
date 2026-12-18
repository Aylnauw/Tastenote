import { useEffect, useRef } from "react";

/** How long a notice stays. */
export const NOTICE_MS = 6000;
/** A notice let go of stays at least this long: the hand may only have slipped off it. */
const LEAST_MS = 1200;

let held = false;
const heard = new Set<() => void>();
/** The pointer or the focus came onto a notice, or left it. */
export function holdNotice(on: boolean) {
  if (held === on) return;
  held = on;
  for (const f of heard) f();
}

/** Runs `done` `ms` after `shown` was put up. The time stands still while a notice is held or the window is out of sight. */
export function runNoticeTimer(ms: number, done: () => void, now = () => performance.now()): () => void {
  let left = ms;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = () => {
    const stop = held || (typeof document !== "undefined" && document.hidden);
    if (stop && timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      left = Math.max(LEAST_MS, left - (now() - since));
    } else if (!stop && timer === undefined) {
      since = now();
      timer = setTimeout(done, left);
    }
  };
  set();
  heard.add(set);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", set);
  return () => {
    clearTimeout(timer);
    heard.delete(set);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", set);
  };
}

/** Takes `shown` away once its time is over. */
export function useNoticeTimer(shown: unknown, ms: number, done: () => void) {
  const now = useRef(done);
  now.current = done;
  useEffect(() => {
    if (!shown) return;
    // A notice that went from under the pointer never said that it was left.
    holdNotice(false);
    return runNoticeTimer(ms, () => now.current());
  }, [shown, ms]);
}
