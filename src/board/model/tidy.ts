import type { BoardNode } from "../types";
import { nodeRect } from "./rects";

/** Room between cards set in order; down, a card's name stands above it in the same room. */
const GAP = { x: 32, y: 48 };

/** What "Tidy up" would set in order: two or more selected items in the same frame, or on the bare board. Comments stay at what they are about. */
export function tidyIds(nodes: BoardNode[]): string[] {
  const picked = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
  // A frame takes its cards along, so they are not moved by themselves as well.
  const own = nodes.filter((n) => n.selected && n.type !== "comment" && n.draggable !== false && !(n.parentId && picked.has(n.parentId)));
  return own.length > 1 && own.every((n) => n.parentId === own[0].parentId) ? own.map((n) => n.id) : [];
}

/**
 * Sets the selected items in rows, in the order they are read now: what stands side by side becomes one
 * row, tops level, equal room between. The corner of the whole stays where it was.
 */
export function tidyUp(nodes: BoardNode[]): BoardNode[] {
  const ids = tidyIds(nodes);
  if (ids.length === 0) return nodes;
  const items = ids.map((id) => ({ id, ...nodeRect(nodes, id) })).sort((a, b) => a.y - b.y || a.x - b.x);
  const left = Math.min(...items.map((r) => r.x));
  const rows: (typeof items)[] = [];
  for (const it of items) {
    const row = rows[rows.length - 1] as (typeof items) | undefined;
    // Side by side: the middle of one lies within the height of the row's first.
    const middle = it.y + it.h / 2;
    if (row && (middle < row[0].y + row[0].h || it.y < row[0].y + row[0].h / 2)) row.push(it);
    else rows.push([it]);
  }
  const by = new Map<string, { x: number; y: number }>();
  let y = items[0].y;
  for (const row of rows) {
    let x = left;
    for (const it of row.sort((a, b) => a.x - b.x || a.y - b.y)) {
      by.set(it.id, { x: x - it.x, y: y - it.y });
      x += it.w + GAP.x;
    }
    y += Math.max(...row.map((r) => r.h)) + GAP.y;
  }
  return nodes.map((n) => {
    const d = by.get(n.id);
    return d && (d.x !== 0 || d.y !== 0) ? { ...n, position: { x: n.position.x + d.x, y: n.position.y + d.y } } : n;
  });
}
