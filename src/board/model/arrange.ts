// Align and spread (1.1.5): two or more selected items line up by an edge or middle, or get equal room between them.

import type { BoardNode } from "../types";
import { nodeRect } from "./rects";
import { thumbSize } from "../geometry";
import { tidyIds } from "./tidy";

export type AlignTo = "left" | "center" | "right" | "top" | "middle" | "bottom";
export type SpreadAlong = "x" | "y";

/** The items Align moves: those Tidy up would (same frame, no comments, not locked). */
export const arrangeIds = tidyIds;

function moved(nodes: BoardNode[], by: Map<string, { x: number; y: number }>): BoardNode[] {
  let changed = false;
  const out = nodes.map((n) => {
    const d = by.get(n.id);
    if (!d || (Math.abs(d.x) < 0.01 && Math.abs(d.y) < 0.01)) return n;
    changed = true;
    return { ...n, position: { x: n.position.x + d.x, y: n.position.y + d.y } };
  });
  return changed ? out : nodes;
}

/** Lines the selected items up on the edge or middle of the box around them all. */
export function alignSelected(nodes: BoardNode[], to: AlignTo): BoardNode[] {
  const ids = arrangeIds(nodes);
  if (ids.length < 2) return nodes;
  const rs = ids.map((id) => ({ id, ...nodeRect(nodes, id) }));
  const left = Math.min(...rs.map((r) => r.x));
  const right = Math.max(...rs.map((r) => r.x + r.w));
  const top = Math.min(...rs.map((r) => r.y));
  const bottom = Math.max(...rs.map((r) => r.y + r.h));
  const by = new Map<string, { x: number; y: number }>();
  for (const r of rs) {
    const dx = to === "left" ? left - r.x : to === "right" ? right - (r.x + r.w) : to === "center" ? (left + right) / 2 - (r.x + r.w / 2) : 0;
    const dy = to === "top" ? top - r.y : to === "bottom" ? bottom - (r.y + r.h) : to === "middle" ? (top + bottom) / 2 - (r.y + r.h / 2) : 0;
    by.set(r.id, { x: dx, y: dy });
  }
  return moved(nodes, by);
}

/** Equal room between three or more items across (x) or down (y); the first and last stay. */
export function spreadSelected(nodes: BoardNode[], along: SpreadAlong): BoardNode[] {
  const ids = arrangeIds(nodes);
  if (ids.length < 3) return nodes;
  const [p, s] = along === "x" ? (["x", "w"] as const) : (["y", "h"] as const);
  const rs = ids.map((id) => ({ id, ...nodeRect(nodes, id) })).sort((a, b) => a[p] - b[p] || a[p] + a[s] - (b[p] + b[s]));
  const first = rs[0];
  const last = rs.reduce((a, b) => (b[p] + b[s] > a[p] + a[s] ? b : a));
  const inner = rs.filter((r) => r !== first && r !== last);
  const room = (last[p] + last[s] - first[p] - rs.reduce((t, r) => t + r[s], 0)) / (rs.length - 1);
  const by = new Map<string, { x: number; y: number }>();
  let at = first[p] + first[s] + room;
  for (const r of inner) {
    by.set(r.id, along === "x" ? { x: at - r.x, y: 0 } : { x: 0, y: at - r.y });
    at += r[s] + room;
  }
  return moved(nodes, by);
}

/** Place and size of one item as the panel shows them: on the board (not in its frame), a card's picture box only. */
export function geometryOf(nodes: BoardNode[], id: string): { rect: { x: number; y: number; w: number; h: number }; sized: boolean; keepsShape: boolean } | null {
  const n = nodes.find((x) => x.id === id);
  if (!n) return null;
  const r = nodeRect(nodes, id);
  if (n.type === "media") {
    const { w, h } = thumbSize(n.data);
    return { rect: { x: r.x, y: r.y, w, h }, sized: n.data.kind !== "Audio", keepsShape: true };
  }
  return { rect: r, sized: n.type === "memo" || n.type === "frame" || n.type === "ink", keepsShape: false };
}

/** Moves or sizes one item to what was typed; a card keeps its shape (W sets H and back). Locked items stay. */
export function setGeometry(nodes: BoardNode[], id: string, p: { x?: number; y?: number; w?: number; h?: number }): BoardNode[] {
  const geo = geometryOf(nodes, id);
  if (!geo) return nodes;
  return nodes.map((n) => {
    if (n.id !== id || n.draggable === false) return n;
    let out: BoardNode = n;
    if (p.x !== undefined || p.y !== undefined) {
      out = { ...out, position: { x: n.position.x + (p.x ?? geo.rect.x) - geo.rect.x, y: n.position.y + (p.y ?? geo.rect.y) - geo.rect.y } };
    }
    if (geo.sized && (p.w !== undefined || p.h !== undefined)) {
      if (out.type === "media") {
        const tw = p.w !== undefined ? p.w : (p.h as number) / out.data.ar;
        // Sized by hand: it no longer waits to take its media's shape.
        const { fit: _f, ...data } = out.data;
        out = { ...out, data: { ...data, tw: Math.round(tw) } };
      } else {
        out = { ...out, width: p.w ?? geo.rect.w, height: p.h ?? geo.rect.h } as BoardNode;
      }
    }
    return out;
  });
}

/** Locks or frees items: a locked one is neither dragged nor deleted. */
export function setLocked(nodes: BoardNode[], ids: Set<string>, locked: boolean): BoardNode[] {
  return nodes.map((n) => {
    if (!ids.has(n.id) || (n.draggable === false) === locked) return n;
    if (locked) return { ...n, draggable: false, deletable: false };
    const { draggable: _d, deletable: _x, ...rest } = n;
    return rest as BoardNode;
  });
}

/** Turns a card's flip or black and white on or off; off is not stored. */
export function setView(nodes: BoardNode[], id: string, p: { flip?: boolean; gray?: boolean }): BoardNode[] {
  return nodes.map((n) => {
    if (n.id !== id || n.type !== "media") return n;
    const data: Record<string, unknown> = { ...n.data };
    for (const k of ["flip", "gray"] as const) {
      if (p[k] === true) data[k] = true;
      else if (p[k] === false) delete data[k];
    }
    return { ...n, data } as BoardNode;
  });
}
