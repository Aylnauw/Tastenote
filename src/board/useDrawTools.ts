import { type Dispatch, type MutableRefObject, type SetStateAction, useState } from "react";
import { type Edge, useReactFlow, type XYPosition } from "@xyflow/react";
import type { BoardState } from "../store/live";
import { askFrameName } from "./nodes/FrameNode";
import { makeInk, makeMemo, MIN_SIZE, setStyle } from "./model/edit";
import { adoptInto, makeFrame, reparent, sortParentsFirst } from "./model/frames";
import { deselect } from "./model/selection";
import type { BoardNode, ShapeForm } from "./types";
import type { Tool, UiAction } from "./uiState";

type Opts = {
  tool: Tool;
  dispatch: Dispatch<UiAction>;
  latest: MutableRefObject<BoardState>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  keepNewInView(): void;
  /** The outline new shapes take, picked over the toolbar. */
  form?: ShapeForm;
};

/** A press that starts on the canvas, not on something that floats over it. */
const onCanvas = (t: Element) => !!t.closest(".react-flow") && !t.closest(".react-flow__panel");

/** The tools that draw with a drag on the canvas, even over cards: Frame, Shape and Pen. */
export function useDrawTools({ tool, dispatch, latest, setNodes, setEdges, keepNewInView, form = "rect" }: Opts) {
  const { screenToFlowPosition } = useReactFlow();
  /** The rectangle of a frame or a shape being drawn, in window px. */
  const [draft, setDraft] = useState<{ from: XYPosition; to: XYPosition } | null>(null);
  /** The pen's stroke being drawn, in window px. */
  const [stroke, setStroke] = useState<XYPosition[] | null>(null);

  const finish = () => {
    setEdges(deselect);
    dispatch({ type: "tool", tool: "select" });
    keepNewInView();
  };

  // Each drag is one stroke; the tool stays on for the next one.
  const addStroke = (points: XYPosition[]) => {
    const pts = points.map((p) => screenToFlowPosition(p));
    setNodes((ns) => {
      const ink = makeInk(pts, ns);
      return ink ? reparent([...ns, ink], ink.id) : ns;
    });
  };

  // A drag draws the shape at that size (FigJam); a click places the default size there.
  const addShape = (a: XYPosition, b: XYPosition, dragged: boolean) => {
    setNodes((ns) => {
      const made = makeMemo(dragged ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : b, ns, undefined, "shape");
      const base = form === "rect" ? made : setStyle([made], made.id, { form })[0];
      const shape = dragged
        ? { ...base, position: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, width: Math.max(MIN_SIZE.memo, Math.abs(b.x - a.x)), height: Math.max(MIN_SIZE.memo, Math.abs(b.y - a.y)) }
        : base;
      return reparent([...deselect(ns), shape], shape.id);
    });
    finish();
  };

  const addFrame = (a: XYPosition, b: XYPosition) => {
    const { nodes } = latest.current;
    const made = makeFrame({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }, nodes);
    if (made === nodes) return;
    const frameId = made[made.length - 1].id;
    // A frame drawn inside another frame nests in it and adopts that frame's cards it encloses.
    const nested = adoptInto(reparent(made, frameId), frameId);
    setNodes(sortParentsFirst(nested.map((n) => (n.selected && n.id !== frameId ? { ...n, selected: false } : n))));
    finish();
    askFrameName(frameId);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((tool !== "pen" && tool !== "frame" && tool !== "shape") || e.button !== 0 || !onCanvas(e.target as Element)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = { x: e.clientX, y: e.clientY };
    if (tool === "pen") setStroke([p]);
    else setDraft({ from: p, to: p });
  };
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const p = { x: e.clientX, y: e.clientY };
    if (stroke) {
      const last = stroke[stroke.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) setStroke([...stroke, p]);
    } else if (draft) setDraft({ from: draft.from, to: p });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (stroke) {
      setStroke(null);
      addStroke(stroke);
      return;
    }
    if (!draft) return;
    setDraft(null);
    const a = screenToFlowPosition(draft.from);
    const b = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    if (tool === "shape") addShape(a, b, Math.abs(e.clientX - draft.from.x) > 6 || Math.abs(e.clientY - draft.from.y) > 6);
    else if (tool === "frame") addFrame(a, b);
    // Any other tool: its key was pressed mid-drag, which cancels the draft.
  };
  const onPointerCancel = () => {
    setDraft(null);
    setStroke(null);
  };
  return { draft, stroke, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel } };
}
