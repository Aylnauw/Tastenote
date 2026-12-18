import type { Connection, Edge, XYPosition } from "@xyflow/react";
import { type Hex, isHex } from "./color";
import { INK_COLORS, SHAPE_FORMS, TEXT_ALIGNS, TEXT_FONTS, TEXT_SIZES, type ShapeFill, type ShapeForm, type StyleKey, type TextAlign, type TextFont, type BoardNode, type InkColor, type ItemStyle, type MediaData, type MemoColor, type MemoData, type MemoLook, type StrokeWidth, type TextSize } from "../types";
import { readArrowStyle, sharedLook } from "./arrowStyle";
import { sortParentsFirst } from "./frames";
import { newId } from "./ids";
import { nodeRect } from "./rects";
import { deselect } from "./selection";

/** Smallest side in px a card may be resized to. */
export const MIN_SIZE = { media: 48, memo: 96, frame: 80 } as const;

/** Media keeps its aspect ratio: only `tw` changes, the height follows from `ar`. */
export function resizeMedia(data: MediaData, width: number): MediaData {
  return { ...data, tw: Math.max(MIN_SIZE.media, Math.round(width)) };
}

export type Corner = "tl" | "tr" | "bl" | "br";

/**
 * Corner resize of a media card's image box (the box sits at the node's top-left; the caption floats above it).
 * `d` is the pointer delta in flow units since drag start. The larger of the width and height pulls wins; the
 * corner opposite the dragged one keeps its absolute position.
 * `bare` (a link card with no picture): its visible box is the footer line, so only the width pull counts and y never moves.
 */
export function resizeMediaFrom(
  corner: Corner,
  start: { x: number; y: number; tw: number },
  data: MediaData,
  d: { dx: number; dy: number },
  bare = false,
): { position: XYPosition; tw: number } {
  const sx = corner[1] === "r" ? 1 : -1;
  const sy = corner[0] === "b" ? 1 : -1;
  const a = sx * d.dx;
  const b = bare ? 0 : (sy * d.dy) / data.ar;
  const tw = resizeMedia(data, start.tw + (Math.abs(a) >= Math.abs(b) ? a : b)).tw;
  const h0 = Math.round(start.tw * data.ar);
  const h1 = Math.round(tw * data.ar);
  return {
    tw,
    position: { x: sx < 0 ? start.x + start.tw - tw : start.x, y: sy < 0 && !bare ? start.y + h0 - h1 : start.y },
  };
}

/** Adds an arrow, in the look the board's arrows share. Self-links, comments and a repeated pair (either direction) return `edges` unchanged. */
export function connectEdge(nodes: BoardNode[], edges: Edge[], c: Connection): Edge[] {
  if (c.source === c.target) return edges;
  const type = (id: string) => nodes.find((n) => n.id === id)?.type;
  if (type(c.source) === "comment" || type(c.target) === "comment") return edges;
  if (edges.some((e) => (e.source === c.source && e.target === c.target) || (e.source === c.target && e.target === c.source))) return edges;
  const style = readArrowStyle(sharedLook(edges));
  const edge: Edge = {
    id: `e-${c.source}-${c.sourceHandle}-${c.target}-${c.targetHandle}`,
    type: "elbow",
    source: c.source,
    target: c.target,
    sourceHandle: c.sourceHandle,
    targetHandle: c.targetHandle,
    ...(Object.keys(style).length > 0 ? { data: style } : {}),
  };
  return [...edges, edge];
}

/**
 * Drops selected nodes with all descendants, selected edges, and edges touching a dropped node.
 * A locked node stays (1.1.5); one inside a frame that goes keeps its place on the board, outside it.
 */
export function removeSelection(nodes: BoardNode[], edges: Edge[]): { nodes: BoardNode[]; edges: Edge[] } {
  const gone = new Set(nodes.filter((n) => n.selected && n.draggable !== false).map((n) => n.id));
  if (gone.size === 0 && !edges.some((e) => e.selected)) return { nodes, edges };
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of nodes) {
      if (n.parentId && gone.has(n.parentId) && !gone.has(n.id) && n.draggable !== false) {
        gone.add(n.id);
        grew = true;
      }
    }
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kept = nodes.filter((n) => !gone.has(n.id)).map((n) => {
    if (!n.parentId || !gone.has(n.parentId)) return n;
    // Its parent goes: it moves out to where it is seen, above every frame that goes.
    let { x, y } = n.position;
    let p = byId.get(n.parentId);
    while (p && gone.has(p.id)) {
      x += p.position.x;
      y += p.position.y;
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    const { parentId: _old, ...rest } = n;
    return (p ? { ...rest, parentId: p.id, position: { x, y } } : { ...rest, position: { x, y } }) as BoardNode;
  });
  return {
    nodes: kept,
    edges: edges.filter((e) => !e.selected && !gone.has(e.source) && !gone.has(e.target)),
  };
}

const LOOK_SIZE: Record<"memo" | MemoLook, { w: number; h: number }> = {
  memo: { w: 184, h: 184 },
  text: { w: 240, h: 48 },
  shape: { w: 200, h: 140 },
  emoji: { w: 96, h: 96 },
};

/** An empty, selected memo centered on `at` (an emoji one starts with its emoji and is not edited). */
export function makeMemo(at: XYPosition, nodes: BoardNode[], author = "Aylyn", look?: MemoLook, text = ""): BoardNode {
  const { w, h } = LOOK_SIZE[look ?? "memo"];
  const data: MemoData = look === "emoji" ? { text, author, look } : look ? { text, author, look, fresh: true } : { text, author, fresh: true };
  return {
    id: newId("memo", nodes),
    type: "memo",
    position: { x: at.x - w / 2, y: at.y - h / 2 },
    width: w,
    height: h,
    selected: true,
    data,
  };
}

/** Merges `patch` into one node's data; other nodes keep their identity. */
export function updateData<T>(nodes: BoardNode[], id: string, patch: Partial<T>): BoardNode[] {
  return nodes.map((n) => (n.id === id ? ({ ...n, data: { ...n.data, ...patch } } as BoardNode) : n));
}

/** Drops the `fresh` flag from one memo or comment. */
export function clearFresh(nodes: BoardNode[], id: string): BoardNode[] {
  return nodes.map((n) => {
    if (n.id !== id || (n.type !== "memo" && n.type !== "comment")) return n;
    const { fresh: _fresh, ...data } = n.data;
    return { ...n, data } as BoardNode;
  });
}

/** What to do when editing ends: a fresh memo or comment left blank is removed. A shape stays: it is a drawing, like a pen stroke. */
export function editEnd(fresh: boolean, text: string, look?: string): "remove" | "keep" {
  return fresh && text.trim() === "" && look !== "shape" ? "remove" : "keep";
}

/** The user's name on notes and comments. */
export const USER = "Aylyn";

/** Adds an empty, selected comment whose pin's top-left is `at`. Pinned to `onNodeId` (never a comment) it moves with that node. */
export function makeComment(at: XYPosition, nodes: BoardNode[], onNodeId: string | null, author = USER): BoardNode[] {
  const host = onNodeId ? nodes.find((n) => n.id === onNodeId && n.type !== "comment") : undefined;
  const origin = host ? nodeRect(nodes, host.id) : { x: 0, y: 0 };
  const comment: BoardNode = {
    id: newId("comment", nodes),
    type: "comment",
    position: { x: at.x - origin.x, y: at.y - origin.y },
    ...(host ? { parentId: host.id } : {}),
    zIndex: 1000,
    selected: true,
    data: { author, text: "", fresh: true },
  };
  return sortParentsFirst([...nodes, comment]);
}

/** A pen stroke from canvas points; null for fewer than two points. */
export function makeInk(pts: XYPosition[], nodes: BoardNode[]): BoardNode | null {
  if (pts.length < 2) return null;
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const w = Math.max(1, Math.max(...pts.map((p) => p.x)) - minX);
  const h = Math.max(1, Math.max(...pts.map((p) => p.y)) - minY);
  const r = (v: number) => Math.round(v * 10) / 10;
  return {
    id: newId("ink", nodes),
    type: "ink",
    position: { x: minX, y: minY },
    width: w,
    height: h,
    data: { points: pts.flatMap((p) => [r(p.x - minX), r(p.y - minY)]), vw: w, vh: h },
  };
}

/** A style change from the inspector, in full values (defaults included); `false` turns a mark off. */
export type StylePatch = {
  ink?: InkColor | Hex;
  width?: StrokeWidth;
  size?: TextSize;
  color?: MemoColor | Hex;
  form?: ShapeForm;
  fill?: ShapeFill;
  bold?: boolean;
  italic?: boolean;
  under?: boolean;
  align?: TextAlign;
  font?: TextFont;
};
const DEFAULTS: Partial<Record<keyof StylePatch, string | boolean>> = { ink: "white", width: "medium", size: "medium", color: "blue", form: "rect", fill: "none", bold: false, italic: false, under: false, font: "sans" };

/** Applies a style change to one memo or ink node; a value equal to its default is removed, not stored. */
export function setStyle(nodes: BoardNode[], id: string, patch: StylePatch): BoardNode[] {
  return nodes.map((n) => {
    if (n.id !== id || (n.type !== "memo" && n.type !== "ink")) return n;
    const data: Record<string, unknown> = { ...n.data };
    for (const [k, v] of Object.entries(patch) as [keyof StylePatch, string | boolean | undefined][]) {
      if (v === undefined) continue;
      if (v === DEFAULTS[k]) delete data[k];
      else data[k] = v;
    }
    return { ...n, data } as BoardNode;
  });
}

const ONE_OF: Partial<Record<StyleKey, readonly string[]>> = {
  width: ["thin", "thick"],
  size: TEXT_SIZES.filter((s) => s !== "medium"),
  form: SHAPE_FORMS.filter((f) => f !== "rect"),
  fill: ["tint", "solid"],
  align: TEXT_ALIGNS,
  font: TEXT_FONTS.filter((f) => f !== "sans"),
};

/** Style fields read from stored data; anything unknown or default is dropped. */
export function readStyle(raw: Record<string, unknown>, keys: StyleKey[]): ItemStyle {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = raw[k];
    if (k === "ink") {
      if ((INK_COLORS.includes(v as InkColor) && v !== "white") || isHex(v)) out.ink = v;
    } else if (k === "bold" || k === "italic" || k === "under") {
      if (v === true) out[k] = true;
    } else if (typeof v === "string" && ONE_OF[k]?.includes(v)) out[k] = v;
  }
  return out as ItemStyle;
}

/** Items that are only board data (no file behind them) and so can be duplicated in place. */
export const canDuplicate = (n: BoardNode): boolean => n.type === "memo" || n.type === "ink" || n.type === "page";

/** ⌘D: copies of the selected memos, texts, shapes, emoji and pen strokes, placed beside them and selected instead. */
export function duplicateSelected(nodes: BoardNode[], gap = 24): BoardNode[] {
  const picked = nodes.filter((n) => n.selected && canDuplicate(n));
  if (picked.length === 0) return nodes;
  const out = deselect(nodes);
  for (const n of picked) {
    // Beside the original, not on top of it (FigJam); past anything already there, so copies never stack.
    const w = n.width ?? n.measured?.width ?? 200;
    const h = n.height ?? n.measured?.height ?? 120;
    const box = (m: BoardNode) => ({ x: m.position.x, y: m.position.y, w: m.width ?? m.measured?.width ?? 0, h: m.height ?? m.measured?.height ?? 0 });
    const hits = (x: number) => out.some((m) => {
      if ((m.parentId ?? null) !== (n.parentId ?? null) || m.type === "frame" || m.type === "comment") return false;
      const b = box(m);
      return x < b.x + b.w && x + w > b.x && n.position.y < b.y + b.h && n.position.y + h > b.y;
    });
    let x = n.position.x + w + gap;
    for (let i = 0; i < 50 && hits(x); i++) x += w + gap;
    const copy = { ...n, id: newId(n.type, out), position: { x, y: n.position.y }, selected: true, data: { ...n.data } } as BoardNode;
    if (copy.type === "memo") delete (copy.data as { fresh?: boolean }).fresh;
    // A copy of Claude's note is the user's own.
    delete copy.data.claude;
    out.push(copy);
  }
  return out;
}
