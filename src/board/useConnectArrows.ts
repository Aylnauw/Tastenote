import { type Dispatch, type SetStateAction, useCallback } from "react";
import { type Connection, type Edge, type FinalConnectionState, useReactFlow } from "@xyflow/react";
import { type Rect, sideToward } from "./geometry";
import { connectEdge } from "./model/edit";
import type { BoardNode } from "./types";

const middle = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Arrows drawn by dragging from a card: onto a dot, or onto a card's body, where they take the side that fits. */
export function useConnectArrows(nodes: BoardNode[], setEdges: Dispatch<SetStateAction<Edge[]>>, onMade: () => void) {
  const { getInternalNode, screenToFlowPosition } = useReactFlow();

  const rectOf = useCallback((id: string): Rect | null => {
    const n = getInternalNode(id);
    return n ? { ...n.internals.positionAbsolute, w: n.measured.width ?? 0, h: n.measured.height ?? 0 } : null;
  }, [getInternalNode]);

  const onConnect = useCallback((c: Connection) => {
    let { sourceHandle, targetHandle } = c;
    // A drag from or onto a card's body joins the sides that face each other.
    if (sourceHandle === "body" || targetHandle === "body") {
      const from = rectOf(c.source);
      const to = rectOf(c.target);
      if (!from || !to) return;
      if (sourceHandle === "body") sourceHandle = sideToward(from, middle(to));
      if (targetHandle === "body") targetHandle = sideToward(to, middle(from));
    }
    setEdges((es) => connectEdge(nodes, es, { ...c, sourceHandle, targetHandle }));
    onMade();
  }, [nodes, setEdges, rectOf, onMade]);

  // An arrow let go over a card's body (not exactly on a dot) still connects, to the side facing the pointer (FigJam).
  const onConnectEnd = useCallback((e: MouseEvent | TouchEvent, s: FinalConnectionState) => {
    if (s.isValid || !s.fromNode || !s.fromHandle) return;
    const source = s.fromNode.id;
    const at = "changedTouches" in e ? e.changedTouches[0] : e;
    if (!at) return;
    const target = document.elementsFromPoint(at.clientX, at.clientY)
      .map((el) => el.closest<HTMLElement>(".react-flow__node")?.dataset.id)
      .find((id) => id !== undefined && id !== source);
    const rect = target ? rectOf(target) : null;
    if (!target || !rect) return;
    const side = sideToward(rect, screenToFlowPosition({ x: at.clientX, y: at.clientY }));
    onConnect({ source, sourceHandle: s.fromHandle.id ?? null, target, targetHandle: side });
  }, [rectOf, screenToFlowPosition, onConnect]);

  return { onConnect, onConnectEnd };
}
