import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction, useCallback } from "react";
import { type Edge, useReactFlow, type XYPosition } from "@xyflow/react";
import type { BoardState } from "../store/live";
import { focusNode, focusSelectedNode, nodeElement, onFrames } from "./dom";
import { frameBounds } from "./geometry";
import { duplicateSelected, makeComment, makeMemo } from "./model/edit";
import { makeFrame, reparent, wrapExactly } from "./model/frames";
import { newId } from "./model/ids";
import { nodeRect } from "./model/rects";
import { deselect } from "./model/selection";
import { askFrameName } from "./nodes/FrameNode";
import type { BoardNode, MemoData, MemoLook } from "./types";

type Opts = {
  canvasEl: RefObject<HTMLElement | null>;
  latest: MutableRefObject<BoardState>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  keepNewInView(): void;
};
type Point = { x: number; y: number };

/** Every way something new comes onto the board without a drag. The new item is the selection, joins the frame it lands in and is brought into view. */
export function useAddItems({ canvasEl, latest, setNodes, setEdges, keepNewInView }: Opts) {
  const { screenToFlowPosition } = useReactFlow();

  /** `change` gets the nodes with nothing selected, and gives them back with the new item. */
  const add = useCallback((change: (ns: BoardNode[]) => BoardNode[]) => {
    setNodes((ns) => change(deselect(ns)));
    setEdges(deselect);
    keepNewInView();
  }, [setNodes, setEdges, keepNewInView]);

  /** A comment at a point of the window, pinned to the card there if there is one. */
  const addComment = useCallback((e: Point, onNodeId: string | null) => {
    const at = screenToFlowPosition({ x: e.x, y: e.y });
    // A canvas comment placed inside a frame joins that frame, like a dropped card.
    add((ns) => reparent(makeComment(at, ns, onNodeId), newId("comment", ns)));
  }, [screenToFlowPosition, add]);

  const commentOnSelection = useCallback(() => {
    const { nodes } = latest.current;
    const card = nodes.find((n) => n.selected && n.type !== "comment");
    if (!card) return;
    const r = nodeRect(nodes, card.id);
    // Beside the card; when the right panel leaves no room there, just above it. Never on the card itself.
    const el = nodeElement(card.id);
    const panel = document.querySelector("aside.right")?.getBoundingClientRect().left ?? window.innerWidth;
    const roomRight = el ? panel - el.getBoundingClientRect().right : Infinity;
    const at = roomRight > 280 ? { x: r.x + r.w + 8, y: r.y } : { x: r.x, y: r.y - 64 };
    add((ns) => makeComment(at, ns, card.id));
  }, [latest, add]);

  /** A memo, text or emoji at a point of the window. */
  const addMemo = useCallback((e: Point, look?: Extract<MemoLook, "text" | "emoji">, emoji = "") => {
    const at = screenToFlowPosition({ x: e.x, y: e.y });
    add((ns) => {
      const made = makeMemo(at, ns, undefined, look, look === "emoji" ? emoji : "");
      // Text starts where you click (its first letter at the pointer), as in FigJam; the others centre on it.
      const memo = look === "text" ? { ...made, position: { x: at.x - 8, y: made.position.y } } : made;
      return reparent([...ns, memo], memo.id);
    });
    // An emoji has no text field to take focus, so the new emoji itself does (Enter, Shift+F10 and Delete act on it).
    if (look === "emoji") onFrames(() => !!document.querySelector(".react-flow__node-memo.selected") && focusSelectedNode());
  }, [screenToFlowPosition, add]);

  /** A memo whose words are there already (an idea), in the middle of what is in view: it does not open for typing. */
  const addWrittenMemo = useCallback((text: string) => {
    const c = canvasEl.current?.getBoundingClientRect();
    if (!c) return;
    const right = document.querySelector(".pvd")?.getBoundingClientRect().left ?? c.right;
    const at = screenToFlowPosition({ x: (c.left + right) / 2, y: c.top + c.height / 2 });
    add((ns) => {
      const made = makeMemo(at, ns, undefined, undefined, text);
      const { fresh: _, ...data } = made.data as MemoData;
      return reparent([...ns, { ...made, data } as BoardNode], made.id);
    });
  }, [canvasEl, screenToFlowPosition, add]);

  /** A page as a card: where it was let go, or in the middle of what is in view. */
  const addPageCard = useCallback((path: string, dropped?: XYPosition) => {
    const c = canvasEl.current?.getBoundingClientRect();
    if (!c) return;
    const at = screenToFlowPosition(dropped ?? { x: c.left + c.width / 2, y: c.top + c.height / 2 });
    add((ns) => {
      const card = { id: newId("page", ns), type: "page", position: { x: at.x - 116, y: at.y - (dropped ? 20 : 56) }, selected: true, data: { page: path } } as BoardNode;
      return reparent([...ns, card], card.id);
    });
  }, [canvasEl, screenToFlowPosition, add]);

  /** Wraps the selection in a new frame (Figma: ⌥⌘G). Its cards are adopted; it nests in a frame it sits in. */
  const frameSelection = useCallback(() => {
    const { nodes } = latest.current;
    const picked = nodes.filter((n) => n.selected && n.type !== "comment").map((n) => n.id);
    if (picked.length === 0) return;
    const made = makeFrame(frameBounds(picked.map((id) => nodeRect(nodes, id)), 24), deselect(nodes));
    if (made.length === nodes.length) return;
    const frameId = made[made.length - 1].id;
    add(() => wrapExactly(made, picked, frameId).map((n) => (n.id === frameId ? { ...n, selected: true } : n)));
    askFrameName(frameId);
  }, [latest, add]);

  const duplicate = useCallback(() => {
    setNodes((ns) => {
      const had = new Set(ns.map((n) => n.id));
      const out = duplicateSelected(ns);
      // A copy that lands outside its frame leaves the frame (membership matches what is drawn).
      return out.filter((n) => !had.has(n.id)).reduce((all, copy) => reparent(all, copy.id), out);
    });
    onFrames(() => {
      const copy = latest.current.nodes.find((n) => n.selected);
      if (!copy) return false;
      focusNode(copy.id);
      return document.activeElement === nodeElement(copy.id);
    });
    setEdges(deselect);
    keepNewInView();
  }, [latest, setNodes, setEdges, keepNewInView]);

  return { addComment, commentOnSelection, addMemo, addWrittenMemo, addPageCard, frameSelection, duplicate };
}
