import { refText } from "../store/refLinks";
import { pageName } from "../store/wiki";
import type { BoardNode } from "./types";

/** Near the same height (within this) two items are in one row. */
const ROW_PX = 80;

/** Row by row from the top, each from left to right. */
export function inReadingOrder(nodes: BoardNode[]): BoardNode[] {
  const down = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
  const rows: BoardNode[][] = [];
  for (const n of down) {
    const row = rows[rows.length - 1];
    if (row && n.position.y - row[0].position.y <= ROW_PX) row.push(n);
    else rows.push([n]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.position.x - b.position.x));
}

/** What items of a board are on a page, left to right and top to bottom: cards as references, page cards as links, memos as list lines. */
export function piecesOf(board: string, nodes: BoardNode[]): string[] {
  return inReadingOrder(nodes).flatMap((n) => {
    if (n.type === "media") return n.data.copying ? [] : [refText(board, n.data.file, n.data.name)];
    if (n.type === "page") return [`- [[${pageName(n.data.page)}]]`];
    if (n.type === "memo" && n.data.look !== "emoji" && n.data.text.trim()) return [`- ${n.data.text.trim().replace(/\s*\n+\s*/g, " ")}`];
    return [];
  });
}
