import type { Edge } from "@xyflow/react";
import type { BoardNode } from "../types";
import { nodeRect, type Rect } from "./rects";

/** Union of the selected nodes' absolute rects, or null when none is selected. */
export function selectionBounds(nodes: BoardNode[], ids: string[]): Rect | null {
  const existing = ids.filter((id) => nodes.some((n) => n.id === id));
  if (existing.length === 0) return null;
  const rects = existing.map((id) => nodeRect(nodes, id));
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y,
  };
}

/** Deselects edges that have exactly one selected end (a box-select side effect). Same array when unchanged. */
export function pruneEdgeSelection(nodes: BoardNode[], edges: Edge[]): Edge[] {
  const sel = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
  const stale = (e: Edge) => !!e.selected && sel.has(e.source) !== sel.has(e.target);
  if (!edges.some(stale)) return edges;
  return edges.map((e) => (stale(e) ? { ...e, selected: false } : e));
}

type Selectable = { id: string; selected?: boolean };

/** Nothing selected. An item that was not selected stays the same object. */
export function deselect<T extends Selectable>(items: T[]): T[] {
  return items.map((x) => (x.selected ? { ...x, selected: false } : x));
}

/** Only `id` selected (null: none). An item whose selection does not change stays the same object. */
export function selectOnly<T extends Selectable>(items: T[], id: string | null): T[] {
  return items.map((x) => (x.selected === (x.id === id) ? x : { ...x, selected: x.id === id }));
}
