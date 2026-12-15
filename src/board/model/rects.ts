import { thumbSize, type Rect } from "../geometry";
import type { BoardNode } from "../types";

export type { Rect };

function sizeOf(n: BoardNode): { w: number; h: number } {
  const w = n.measured?.width ?? n.width;
  const h = n.measured?.height ?? n.height;
  if (w != null && h != null) return { w, h };
  switch (n.type) {
    case "media":
      return thumbSize(n.data); // image box only, caption excluded
    case "memo":
      return { w: 184, h: 184 };
    case "page":
      return { w: 232, h: 112 };
    case "comment":
      return { w: 28, h: 28 };
    default:
      return { w: 0, h: 0 };
  }
}

/** Absolute canvas rect: position summed along the parent chain. */
export function nodeRect(nodes: BoardNode[], id: string): Rect {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const self = byId.get(id);
  if (!self) throw new Error(`nodeRect: unknown node ${id}`);
  let x = 0;
  let y = 0;
  const seen = new Set<string>();
  for (let n: BoardNode | undefined = self; n && !seen.has(n.id); n = n.parentId ? byId.get(n.parentId) : undefined) {
    seen.add(n.id);
    x += n.position.x;
    y += n.position.y;
  }
  return { x, y, ...sizeOf(self) };
}
