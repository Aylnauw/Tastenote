import { UnreadError } from "./boards";
import { flushWithin } from "./useAutosave";

/**
 * Runs the last save before the window closes. `unread` names card files that could not be read:
 * everything else was written by then, so the window can still close if the user says to leave
 * those changes out.
 */
export async function saveForClose(save: () => Promise<void>, ms: number): Promise<{ ok: true } | { ok: false; unread?: string[] }> {
  let unread: string[] | undefined;
  const run = save().catch((e: unknown) => {
    if (e instanceof UnreadError) unread = e.files;
    throw e;
  });
  // The save itself keeps going if the wait ends first; its failure is read by whoever waits on it next.
  run.catch(() => {});
  if (await flushWithin(() => run, ms)) return { ok: true };
  return unread ? { ok: false, unread } : { ok: false };
}
