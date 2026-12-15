import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { XYPosition } from "@xyflow/react";
import type { BoardState } from "../store/live";
import { overDockedPage } from "./dom";
import { frameAt, reparent } from "./model/frames";
import type { BoardNode } from "./types";

type DragEvent = MouseEvent | TouchEvent | React.MouseEvent;
type Opts = {
  nodes: BoardNode[];
  latest: MutableRefObject<BoardState>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  /** Opens the collapsed frames above these in the layers list. */
  reveal(nodes: BoardNode[], ids: string[]): void;
  /** Cards let go over the page beside the board. */
  onPage(ids: readonly string[]): void;
};

/** Dragging cards: into and out of frames, or onto the page beside the board (they go on it and stay where they were). */
export function useCardDrag({ nodes, latest, setNodes, reveal, onPage }: Opts) {
  /** The frame the dragged card would drop into; null when it stays in its own. */
  const [dropId, setDropId] = useState<string | null>(null);
  const [overPage, setOverPage] = useState(false);
  const from = useRef(new Map<string, XYPosition>());
  const justDropped = useRef<string[]>([]);

  const onNodeDragStart = useCallback((_: unknown, __: BoardNode, dragged: BoardNode[]) => {
    from.current = new Map(dragged.map((d) => [d.id, d.position]));
  }, []);
  const onNodeDrag = useCallback((e: DragEvent, node: BoardNode) => {
    const over = overDockedPage(e);
    setOverPage(over);
    if (over) return setDropId(null);
    const ns = latest.current.nodes.map((n) => (n.id === node.id ? { ...n, position: node.position } : n));
    const target = frameAt(ns, node.id);
    setDropId(target !== (node.parentId ?? null) ? target : null);
  }, [latest]);
  // On release every dragged node joins the frame under its centre, or the canvas.
  const onNodeDragStop = useCallback((e: DragEvent, _: BoardNode, dragged: BoardNode[]) => {
    setDropId(null);
    setOverPage(false);
    const ids = dragged.map((d) => d.id);
    if (overDockedPage(e)) {
      const was = from.current;
      setNodes((ns) => ns.map((n) => (was.has(n.id) ? { ...n, position: was.get(n.id)! } : n)));
      onPage(ids);
      return;
    }
    setNodes((ns) => ids.reduce(reparent, ns));
    justDropped.current = ids;
  }, [setNodes, onPage]);
  // After the drop is rendered, open the collapsed frames above what was dropped.
  useEffect(() => {
    if (justDropped.current.length === 0) return;
    reveal(nodes, justDropped.current);
    justDropped.current = [];
  }, [nodes, reveal]);

  return { dropId, overPage, onNodeDragStart, onNodeDrag, onNodeDragStop };
}
