import { useEffect, useMemo, useRef, useState } from "react";

type Timers = {
  set: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clear: (t: ReturnType<typeof setTimeout>) => void;
};
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) };

/**
 * Debounced, serialized saving: `schedule` saves `delayMs` after the last call. Saves never
 * overlap; a schedule or flush that lands during a save runs one more save after it.
 * `onStatus(true)` after a save fails, `onStatus(false)` after one goes through.
 */
export function createSaver(
  save: () => Promise<void>,
  delayMs = 500,
  timers: Timers = realTimers,
  onStatus: (failed: boolean) => void = () => {},
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let again = false;
  // The last save threw: the changes are still owed, so the next flush tries again.
  let failed = false;

  const run = (): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await save();
        } while (again);
        failed = false;
        onStatus(false);
      } catch (e) {
        failed = true;
        onStatus(true);
        throw e;
      } finally {
        running = null;
      }
    })();
    return running;
  };
  const stop = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  return {
    schedule() {
      stop();
      timer = timers.set(() => {
        timer = null;
        run().catch((e) => console.error("autosave failed", e));
      }, delayMs);
    },
    /** Saves now if a save was due or the last one failed; resolves once nothing is left to write. */
    flush(): Promise<void> {
      if (timer !== null || (failed && !running)) {
        stop();
        return run();
      }
      return running ?? Promise.resolve();
    },
    cancel() {
      stop();
      again = false;
      failed = false;
    },
  };
}

/**
 * Resolves true once `flush` has finished, false if it fails or takes longer than `ms` (the save
 * may still be running then). No flush counts as done.
 */
export function flushWithin(flush: (() => Promise<void>) | null, ms: number, timers: Timers = realTimers): Promise<boolean> {
  if (!flush) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = timers.set(() => {
      console.error(`save did not finish within ${ms}ms`);
      resolve(false);
    }, ms);
    flush().then(
      () => {
        timers.clear(t);
        resolve(true);
      },
      (e: unknown) => {
        timers.clear(t);
        console.error("could not save", e);
        resolve(false);
      },
    );
  });
}

/**
 * Saves `nodes`/`edges` 0.5s after they last changed. The state the board opened with is not
 * saved; `flush` writes anything still due (board switch, window close). `failed` is true while
 * the last save failed.
 */
export function useAutosave<N, E>(
  enabled: boolean,
  nodes: N,
  edges: E,
  save: (nodes: N, edges: E) => Promise<void>,
): { flush(): Promise<void>; failed: boolean } {
  const latest = useRef({ nodes, edges, save });
  latest.current = { nodes, edges, save };
  // Compared by identity, so StrictMode's second effect run does not count as a change.
  const initial = useRef({ nodes, edges });
  const [failed, setFailed] = useState(false);
  const saver = useMemo(
    () => createSaver(() => latest.current.save(latest.current.nodes, latest.current.edges), 500, realTimers, setFailed),
    [],
  );

  useEffect(() => {
    if (!enabled) return;
    if (nodes === initial.current.nodes && edges === initial.current.edges) return;
    saver.schedule();
  }, [enabled, nodes, edges, saver]);

  // Leaving the board must not drop a pending save.
  useEffect(() => () => void saver.flush().catch((e) => console.error("autosave failed", e)), [saver]);

  return useMemo(() => ({ flush: () => saver.flush(), failed }), [saver, failed]);
}
