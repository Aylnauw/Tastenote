import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { inboxOf, type LoadedBoard } from "../store/boards";
import type { ChangeRecord } from "../store/changes";
import type { BoardFs } from "../store/fs";
import type { BoardState } from "../store/live";
import { type Cards, createSync, type Held, type Left, type Old, type Restored } from "../store/sync";
import type { BoardNode } from "./types";
import { nfc } from "../store/text";

type Opts = {
  /** Null keeps the board in memory only. */
  fs: BoardFs | null;
  board: LoadedBoard;
  frozenRef: MutableRefObject<boolean>;
  nodes: BoardNode[];
  get(): BoardState;
  holds(): Held | null;
  /** Shows an outside change before it returns (see Screen.apply). */
  apply(cards: Cards | null, board: Cards | null): void;
  /** Shows a restored version as one undo step. */
  replace(s: BoardState): void;
  /** Claude just changed the board. */
  onChanges(fresh: ChangeRecord[]): void;
};

/** Keeps the open board and its folder as one: `save` writes the user's changes; changes made by others show by themselves. `inbox`: every loose file of the folder, those on cards included. */
export function useSync(opts: Opts) {
  const { fs, board, frozenRef, nodes } = opts;
  const ref = useRef(opts);
  ref.current = opts;
  const [inbox, setInbox] = useState(() => (fs ? inboxOf(fs, board.name, board.scan) : board.inbox));
  const [transcripts, setTranscripts] = useState(board.scan.transcripts);
  const [changes, setChanges] = useState<ChangeRecord[]>([]);
  // False once this board's view is gone: its last save may still run, but nothing can be shown any more.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const sync = useMemo(
    () =>
      fs &&
      createSync(fs, board, {
        get: () => ref.current.get(),
        holds: () => ref.current.holds(),
        frozen: () => frozenRef.current,
        inbox: (items) => { if (live.current) setInbox(items); },
        transcripts: (names) => { if (live.current) setTranscripts(names); },
        changes(all, fresh) {
          if (!live.current) return;
          setChanges(all);
          if (fresh.length > 0) ref.current.onChanges(fresh);
        },
        apply(cards, change) {
          if (!live.current) return false;
          ref.current.apply(cards, change);
          return true;
        },
        replace(s) {
          if (!live.current) return false;
          ref.current.replace(s);
          return true;
        },
      }),
    [fs, board, frozenRef],
  );
  const pull = useCallback(() => void sync?.pull().catch((e: unknown) => console.error("could not read the board again", e)), [sync]);

  useEffect(() => {
    if (!fs) return;
    const me = nfc(board.name);
    // What was done while the board was closed, and anything since it was read.
    pull();
    const stop = fs.watch((name) => { if (nfc(name) === me) pull(); });
    // In case an event was missed (the Mac slept, the folder is on a drive that sends none).
    window.addEventListener("focus", pull);
    return () => {
      stop();
      window.removeEventListener("focus", pull);
    };
  }, [fs, board.name, pull]);

  // What was left alone under the user's hands comes in once they let go.
  const busy = nodes.some((n) => n.dragging || n.resizing);
  useEffect(() => {
    if (!sync) return;
    const settle = () => setTimeout(() => { if (sync.owed()) pull(); }, 0);
    if (!busy) settle();
    document.addEventListener("focusout", settle);
    return () => document.removeEventListener("focusout", settle);
  }, [sync, busy, pull]);

  const save = useCallback(() => sync?.save() ?? Promise.resolve(), [sync]);
  const revert = useCallback((s: BoardState, rec: ChangeRecord) => sync?.revert(s, rec) ?? { state: s, changed: false, kept: [] }, [sync]);
  const left = useCallback((s: BoardState, recs: ChangeRecord[]): Left[] => (recs.length > 0 && sync?.left(s, recs)) || [], [sync]);
  const restore = useCallback((old: Old, item?: string): Promise<Restored> => sync?.restore(old, item) ?? Promise.resolve("closed"), [sync]);
  const takeFiles = useCallback((rec: ChangeRecord) => sync?.takeFiles(rec) ?? Promise.resolve({ changed: false, kept: [] }), [sync]);
  return { save, inbox, changes, transcripts, revert, left, restore, takeFiles };
}
