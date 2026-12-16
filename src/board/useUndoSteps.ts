import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { Edge } from "@xyflow/react";
import type { BoardState } from "../store/live";
import { type Cards, savedText as savedTextOf } from "../store/sync";
import { filesLeft } from "./deleteNote";
import type { Rect } from "./geometry";
import { removeSelection } from "./model/edit";
import { changeKind, emptyHistory, type History, record, redo, stepResult, takeOutside, undo } from "./model/history";
import { nodeRect } from "./model/rects";
import type { BoardNode } from "./types";

/** What a save would write; equal text means there is nothing to save (selection, measuring). */
const savedText = (nodes: BoardNode[], edges: Edge[]) => savedTextOf({ nodes, edges });

/** Each board keeps its own steps while the app is open, so ⌘Z still works after visiting another board and coming back. */
const HISTORIES = new Map<string, History<BoardState>>();

/** A drag, a file still copying or a new memo or comment being written: recorded once it has ended. */
const unfinished = (n: BoardNode) => n.dragging || (n.type === "media" ? n.data.copying : (n.type === "memo" || n.type === "comment") && n.data.fresh);

type Opts = {
  board: string;
  latest: MutableRefObject<BoardState>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  /** The app's own steps (a board renamed or moved to the Trash), which ⌘Z takes back too. */
  onBoardUndo(dir: "undo" | "redo"): Promise<boolean>;
  boardActionHas(dir: "undo" | "redo"): boolean;
  boardActionFirst(): boolean;
  onBoardEdited(): void;
  /** The restore whose Undo was on offer is no longer the last step. */
  onRestoreStale(): void;
  revealIfHidden(id: string): void;
  revealFlowRect(r: Rect): void;
};
export type Deleted = { n: number; files: number; at: number };

/** ⌘Z on the board: one step per change a save would write (selection and measuring never count), and "Deleted · Undo". */
export function useUndoSteps(opts: Opts) {
  const { board, latest, setNodes, setEdges, revealIfHidden, revealFlowRect } = opts;
  const now = useRef(opts);
  now.current = opts;
  const history = useRef<History<BoardState>>(HISTORIES.get(board) ?? emptyHistory());
  useEffect(() => () => { HISTORIES.set(board, history.current); }, [board]);
  const recorded = useRef<BoardState | null>(null);
  /** "Deleted · Undo": every delete says what went and how to bring it back. */
  const [deleted, setDeleted] = useState<Deleted | null>(null);
  // The steps that the Undo of the two notes stands for: the delete ("pending" until it is recorded) and the restore.
  const deleteKey = useRef<string | null>(null);
  const restoreKey = useRef<string | null>(null);

  const recordStep = useCallback((nodes: BoardNode[], edges: Edge[]) => {
    // Once per state: a late effect must not put an older one on top of an outside change.
    if (recorded.current?.nodes === nodes && recorded.current.edges === edges) return;
    recorded.current = { nodes, edges };
    if (nodes.some(unfinished)) return;
    const prev = history.current.cur;
    const merge = prev && prev.value.edges.length === edges.length ? changeKind(prev.value.nodes, nodes) : undefined;
    // A new card fitting itself to its picture (data.fit goes away) is the app's doing, not a step.
    // One that is told to fit (a living page turned into its picture) was the user's.
    const fits = (ns: BoardNode[]) => new Set(ns.flatMap((n) => (n.type === "media" && n.data.fit ? [n.id] : [])));
    const passive = merge !== undefined && merge.includes("data.fit") && [...fits(nodes)].every((id) => fits(prev!.value.nodes).has(id));
    const key = savedText(nodes, edges);
    history.current = record(history.current, { value: { nodes, edges }, key, merge, passive }, performance.now());
    if (prev && prev.key !== key) now.current.onBoardEdited();
    // The delete note's Undo stands for the delete only: once a newer step exists it closes (⌘Z still steps back).
    if (deleteKey.current === "pending") deleteKey.current = key;
    else if (deleteKey.current !== null && key !== deleteKey.current) {
      deleteKey.current = null;
      setDeleted(null);
    }
    // "Restored the board · Undo" likewise: after ⌘Z or a newer step its Undo would take back something else.
    if (restoreKey.current !== null && key !== restoreKey.current) {
      restoreKey.current = null;
      now.current.onRestoreStale();
    }
  }, []);

  /** Takes a change made outside the board into the steps: `cards` (md and file values) into every one, `change` as a step of its own. */
  const recordOutside = useCallback((cards: Cards | null, change: Cards | null) => {
    // What is on screen is recorded first, then the outside change goes on top.
    recordStep(latest.current.nodes, latest.current.edges);
    history.current = takeOutside(history.current, cards, change, savedTextOf, performance.now());
  }, [latest, recordStep]);

  /** The step just made is a restore, whose note offers to undo it (`can`). */
  const markRestore = useCallback((can: boolean) => {
    restoreKey.current = can ? (history.current.cur?.key ?? null) : null;
  }, []);

  const step = useCallback((dir: "undo" | "redo") => {
    const { boardActionFirst, boardActionHas, onBoardUndo } = now.current;
    const r = (dir === "undo" ? undo : redo)(history.current);
    // A rename or a move to the Trash is the newest thing until the board is edited; with nothing of its own to step, it is the next one.
    if ((boardActionFirst() || !r) && boardActionHas(dir)) {
      setDeleted(null);
      void onBoardUndo(dir);
      return;
    }
    if (!r) return;
    setDeleted(null);
    history.current = r.history;
    const was = latest.current.nodes;
    const { selected, changed, gone } = stepResult(was, r.apply.nodes, (n) => savedText([n], []));
    setNodes(r.apply.nodes.map((n) => {
      const still = n.dragging ? { ...n, dragging: false } : n;
      return !!still.selected === selected.has(n.id) ? still : { ...still, selected: selected.has(n.id) };
    }));
    setEdges(r.apply.edges);
    // An undo you cannot see looks like nothing happened: bring the changed item, or where one was, into view.
    if (changed) setTimeout(() => revealIfHidden(changed.id), 60);
    else if (gone) revealFlowRect(nodeRect(was, gone.id));
  }, [latest, setNodes, setEdges, revealIfHidden, revealFlowRect]);

  /** Deletes what is selected and says so; false when nothing was. */
  const deleteSelection = useCallback((): boolean => {
    const { nodes, edges } = latest.current;
    const next = removeSelection(nodes, edges);
    if (next.nodes === nodes && next.edges === edges) return false;
    setNodes(next.nodes);
    setEdges(next.edges);
    // Arrows that went with their cards are not counted: "Deleted 1 item" after deleting one card.
    const cards = nodes.length - next.nodes.length;
    setDeleted({ n: cards > 0 ? cards : edges.length - next.edges.length, files: filesLeft(nodes, next.nodes), at: Date.now() });
    deleteKey.current = "pending";
    return true;
  }, [latest, setNodes, setEdges]);

  useEffect(() => {
    if (!deleted) return;
    const t = setTimeout(() => setDeleted(null), 4000);
    return () => clearTimeout(t);
  }, [deleted]);

  return { recordStep, recordOutside, markRestore, step, deleteSelection, deleted };
}
