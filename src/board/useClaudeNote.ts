import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useEffect, useState } from "react";
import type { Edge } from "@xyflow/react";
import { type ChangeRecord, keptText } from "../store/changes";
import type { BoardState } from "../store/live";
import type { useSync } from "./useSync";
import type { BoardNode } from "./types";

/** `rec`: "Claude added 5 notes · Undo"; `text`: what an undo of it had to leave. `own`: about a restore of the user's, with ⌘Z to take it back. */
export type ClaudeNote = { rec?: ChangeRecord; text?: string; own?: { undo: boolean }; at: number };

/** The note about Claude's last change: shown for eight seconds, or for as long as the pointer or the focus is on it. */
export function useClaudeNote() {
  const [note, setNote] = useState<ClaudeNote | null>(null);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!note || held) return;
    const t = setTimeout(() => setNote(null), 8000);
    return () => clearTimeout(t);
  }, [note, held]);
  const show = useCallback((next: Omit<ClaudeNote, "at">) => {
    setHeld(false);
    setNote({ ...next, at: performance.now() });
  }, []);
  const close = useCallback(() => setNote(null), []);
  const closeOwn = useCallback(() => setNote((n) => (n?.own ? null : n)), []);
  return { note, hold: setHeld, show, close, closeOwn };
}

type Opts = Pick<ReturnType<typeof useSync>, "revert" | "takeFiles"> &
  Pick<ReturnType<typeof useClaudeNote>, "show" | "close"> & {
    latest: MutableRefObject<BoardState>;
    setNodes: Dispatch<SetStateAction<BoardNode[]>>;
    setEdges: Dispatch<SetStateAction<Edge[]>>;
  };

/** Takes back one of Claude's changes: an edit like any other, so ⌘Z brings it back. */
export function useUndoClaude({ revert, takeFiles, show, close, latest, setNodes, setEdges }: Opts) {
  return useCallback((rec: ChangeRecord) => {
    const tell = (r: { changed: boolean; kept: Parameters<typeof keptText>[1] }) => {
      const text = keptText(r.changed, r.kept);
      if (text === null) close();
      else show({ text });
    };
    // Files Claude made (a transcript) are not on the board: they move out of the folder.
    if (rec.files?.length) {
      void takeFiles(rec).then(tell, (e: unknown) => console.error("could not undo", e));
      return;
    }
    const r = revert(latest.current, rec);
    if (r.changed) {
      setNodes(r.state.nodes);
      setEdges(r.state.edges);
    }
    tell(r);
  }, [revert, takeFiles, show, close, latest, setNodes, setEdges]);
}
