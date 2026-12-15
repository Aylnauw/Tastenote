type Rect = { x: number; y: number; w: number; h: number };
export type Placed = { x: number; y: number; /** How far the board has to move for the card to be where `x`, `y` say after it. */ pan: { x: number; y: number } };

const GAP = 18;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The open pin card: inside `area` (the board between the panels and the toolbar) and off `pic`, the
 * picture it belongs to. Right of it, level with the pin; else left, under or over it, a side that
 * covers none of the `others` (the other cards) before one that does. When no side
 * has room but picture and card fit together, the board moves just enough. A picture larger than
 * that keeps the card at the far side from the spot.
 */
export function placeCard(pic: Rect, pinY: number, area: Rect, size: { w: number; h: number }, others: Rect[] = []): Placed {
  const right = area.x + area.w;
  const bottom = area.y + area.h;
  const level = clamp(pinY - 20, area.y, bottom - size.h);
  const along = clamp(pic.x, area.x, right - size.w);
  const still = { x: 0, y: 0 };
  const sides = [
    pic.x + pic.w + GAP + size.w <= right && pic.x + pic.w + GAP >= area.x && { x: pic.x + pic.w + GAP, y: level },
    pic.x - GAP - size.w >= area.x && pic.x - GAP <= right && { x: pic.x - GAP - size.w, y: level },
    pic.y + pic.h + GAP + size.h <= bottom && pic.y + pic.h + GAP >= area.y && { x: along, y: pic.y + pic.h + GAP },
    pic.y - GAP - size.h >= area.y && pic.y - GAP <= bottom && { x: along, y: pic.y - GAP - size.h },
  ].filter((p): p is { x: number; y: number } => p !== false);
  const side = sides.find((p) => !others.some((o) => overlaps({ ...p, ...size }, o))) ?? sides[0];
  if (side) return { ...side, pan: still };
  if (pic.w + GAP + size.w <= area.w && pic.h <= area.h) {
    // Both fit side by side: the picture moves left (and into view), the card follows it.
    const x = clamp(pic.x, area.x, right - size.w - GAP - pic.w);
    const y = clamp(pic.y, area.y, bottom - pic.h);
    return { x: pic.x + pic.w + GAP, y: clamp(pinY + (y - pic.y) - 20, area.y, bottom - size.h) - (y - pic.y), pan: { x: x - pic.x, y: y - pic.y } };
  }
  const low = pinY < area.y + area.h / 2;
  return { x: right - size.w, y: low ? bottom - size.h : area.y, pan: still };
}

type Point = { x: number; y: number };
/** Marks in the order they were made, each at least `min` px from those before it: none hides another. */
export function spread(points: Point[], min: number): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    let at = p;
    // Out from where it belongs, ring by ring, to the first free place.
    for (let ring = 1; out.some((q) => Math.hypot(at.x - q.x, at.y - q.y) < min - 0.01) && ring <= 4; ring++) {
      for (let k = 0; k < 8 * ring; k++) {
        const angle = (k * Math.PI) / (4 * ring);
        at = { x: p.x + ring * (min / 2) * Math.cos(angle), y: p.y + ring * (min / 2) * Math.sin(angle) };
        if (!out.some((q) => Math.hypot(at.x - q.x, at.y - q.y) < min - 0.01)) break;
      }
    }
    out.push(at);
  }
  return out;
}

/**
 * Where the i-th of n whole-card marks sits above a selected card `cardW` px wide on screen, from its
 * left edge: 20 px in and 20 px apart, but never up to the connection dot in the middle of the edge.
 */
export function wholeX(i: number, n: number, cardW: number): number {
  return Math.min(20 + i * 20, cardW / 2 - 18 - (n - 1 - i) * 16);
}
