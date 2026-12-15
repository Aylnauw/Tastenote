import { sideToward } from "../board/geometry";
import { parseBoard, type Raw, type RawBoard } from "./merge";
import { nfc } from "./text";

// Arrows between two cards of one board, made and taken away where the board is not open (the graph).
// Text of board.json to text; the open board takes the change in as it does any other from outside.

const num = (v: unknown, or = 0) => (typeof v === "number" && Number.isFinite(v) ? v : or);
const nodesOf = (b: RawBoard) => (b.nodes as Raw[]).filter((n) => n !== null && typeof n === "object");

/** A card's box on the canvas; its place is counted from the frame it is in. */
function boxOf(nodes: Raw[], card: Raw): { x: number; y: number; w: number; h: number } {
  const at = { x: 0, y: 0 };
  const seen = new Set<unknown>();
  for (let n: Raw | undefined = card; n && !seen.has(n.id); n = nodes.find((p) => p.id === n!.parentId)) {
    seen.add(n.id);
    const p = n.position as { x?: unknown; y?: unknown } | undefined;
    at.x += num(p?.x);
    at.y += num(p?.y);
    if (n.parentId === undefined) break;
  }
  const w = num(card.tw, num(card.width, 200));
  return { ...at, w, h: num(card.height, w * num(card.ar, 1)) };
}

const joins = (e: unknown, a: ReadonlySet<unknown>, b: ReadonlySet<unknown>) => {
  const { source, target } = (e ?? {}) as Raw;
  return (a.has(source) && b.has(target)) || (a.has(target) && b.has(source));
};

const cardsOf = (b: RawBoard, file: string) => nodesOf(b).filter((n) => n.type === "media" && typeof n.file === "string" && nfc(n.file) === nfc(file));
const idsOf = (cards: Raw[]) => new Set<unknown>(cards.map((n) => n.id));

/** board.json with an arrow from card `from` to card `to`. The same text when there is one; null when a card is not there or the file cannot be read. */
export function withArrow(text: string, from: string, to: string): string | null {
  const board = parseBoard(text);
  if (!board) return null;
  const [as, bs] = [cardsOf(board, from), cardsOf(board, to)];
  if (as.length === 0 || bs.length === 0) return null;
  if (board.edges.some((e) => joins(e, idsOf(as), idsOf(bs)))) return text;
  const [a, b] = [as[0], bs[0]];
  const nodes = nodesOf(board);
  const [p, q] = [boxOf(nodes, a), boxOf(nodes, b)];
  const mid = (r: typeof p) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const [sourceHandle, targetHandle] = [sideToward(p, mid(q)), sideToward(q, mid(p))];
  const edge = { id: `e-${String(a.id)}-${sourceHandle}-${String(b.id)}-${targetHandle}`, source: a.id, target: b.id, sourceHandle, targetHandle };
  return write({ ...board, edges: [...board.edges, edge] });
}

/** board.json without the arrows between two cards, either way round, and those arrows. */
export function withoutArrow(text: string, one: string, other: string): { text: string; cut: unknown[] } | null {
  const board = parseBoard(text);
  if (!board) return null;
  const [a, b] = [idsOf(cardsOf(board, one)), idsOf(cardsOf(board, other))];
  const cut = board.edges.filter((e) => joins(e, a, b));
  return { text: cut.length === 0 ? text : write({ ...board, edges: board.edges.filter((e) => !cut.includes(e)) }), cut };
}

/** board.json with arrows put back, but for those that are there again or whose cards are gone. */
export function putArrows(text: string, arrows: unknown[]): string | null {
  const board = parseBoard(text);
  if (!board) return null;
  const ids = idsOf(nodesOf(board));
  const back = (arrows as Raw[]).filter((e) => ids.has(e.source) && ids.has(e.target) && !(board.edges as Raw[]).some((x) => x?.id === e.id));
  return back.length === 0 ? text : write({ ...board, edges: [...board.edges, ...back] });
}

const write = (b: RawBoard) => `${JSON.stringify(b, null, 2)}\n`;
