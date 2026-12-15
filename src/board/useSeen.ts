import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BoardFs } from "../store/fs";
import { markSeen, readSeen, type Seen } from "../store/seen";

/** What the user has read of Claude's. Null: not known (an older version, still loading): no dots. */
export const SeenContext = createContext<{ seen: Seen; mark(comment: string, message: string): void } | null>(null);

/** Words typed into a thread and not sent, per comment, while the app is open. */
export const DRAFTS = new Map<string, string>();

export function useSeen(fs: BoardFs | null, board: string, comments: () => Set<string>) {
  const [seen, setSeen] = useState<Seen | null>(null);
  const here = useRef(comments);
  here.current = comments;
  useEffect(() => {
    let live = true;
    (fs ? readSeen(fs, board) : Promise.resolve({})).then(
      (s) => { if (live) setSeen(s); },
      (e: unknown) => { console.error("could not read what was read", e); if (live) setSeen({}); },
    );
    return () => { live = false; };
  }, [fs, board]);
  const mark = useCallback((comment: string, message: string) => {
    setSeen((s) => ({ ...s, [comment]: message }));
    if (fs) void markSeen(fs, board, comment, message, here.current()).catch((e: unknown) => console.error("could not note what was read", e));
  }, [fs, board]);
  return useMemo(() => (seen ? { seen, mark } : null), [seen, mark]);
}
