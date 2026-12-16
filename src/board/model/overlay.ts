import type { Rect } from "./rects";

/** React Flow viewport transform: [translateX, translateY, zoom]. */
export type Transform = [number, number, number];
export type BarAlign = "start" | "center" | "end";

/** Selection bar: fixed 180×34 screen size, its bottom 36px above the selection (NodeToolbar offset). */
export const BAR = { w: 180, h: 34, gap: 36 };
/** The bar of a sticky note is wider: it holds the colors. */
export const MEMO_BAR_W = 340;

/** Bars and bubbles stay this far inside the canvas edge. */
export const EDGE_MARGIN = 16;

export function toScreen(r: Rect, [tx, ty, k]: Transform): Rect {
  return { x: r.x * k + tx, y: r.y * k + ty, w: r.w * k, h: r.h * k };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Centre the bar over the selection unless that pushes it past a canvas side edge. */
export function barAlign(sel: Rect, canvasW: number, margin = EDGE_MARGIN, w = BAR.w): BarAlign {
  const cx = sel.x + sel.w / 2;
  if (cx + w / 2 > canvasW - margin) return "end";
  if (cx - w / 2 < margin) return "start";
  return "center";
}

export function barRect(sel: Rect, align: BarAlign, w = BAR.w): Rect {
  const x = align === "start" ? sel.x : align === "end" ? sel.x + sel.w - w : sel.x + sel.w / 2 - w / 2;
  return { x, y: sel.y - BAR.gap - BAR.h, w, h: BAR.h };
}

/** True when the selection or its bar would sit under a floating widget (all rects in canvas screen px). */
export function selectionHitsWidget(sel: Rect | null, widget: Rect | null, canvasW: number): boolean {
  if (!sel || !widget) return false;
  const align = barAlign(sel, canvasW);
  // The bar may sit above or (flipped) below the selection; either one under the tray sends it aside.
  return overlaps(sel, widget) || overlaps(barRect(sel, align), widget) || overlaps(barRectBelow(sel, align), widget);
}

/** A comment opens its bubble to the left of the pin when the bubble would cross the canvas right edge. */
export function bubbleFlips(pinRight: number, bubbleW: number, gap: number, canvasW: number, margin = EDGE_MARGIN): boolean {
  return pinRight + gap + bubbleW > canvasW - margin;
}

/** Below the selection instead: same gap. */
export function barRectBelow(sel: Rect, align: BarAlign, w = BAR.w): Rect {
  const above = barRect(sel, align, w);
  return { ...above, y: sel.y + sel.h + BAR.gap };
}

/**
 * The bar sits above the selection unless that covers another card (or leaves the canvas top) and
 * below is clear; then it flips under it. All rects in canvas screen px.
 */
export function barSide(sel: Rect, others: Rect[], canvasW: number, canvasH: number, margin = EDGE_MARGIN, chrome: Rect[] = [], w = BAR.w): "top" | "bottom" {
  const align = barAlign(sel, canvasW, margin, w);
  const up = barRect(sel, align, w);
  const down = barRectBelow(sel, align, w);
  // Off the canvas or under the toolbar, a panel or the zoom chip, the bar cannot be used at all;
  // covering another card is the lesser cost.
  const upOff = up.y < margin || chrome.some((c) => overlaps(up, c));
  const downOff = down.y + down.h > canvasH - margin || chrome.some((c) => overlaps(down, c));
  if (upOff) {
    if (!downOff) return "bottom";
    // Both blocked: off the canvas edge is worse than over a panel or tray, so go to the side still on the canvas.
    return up.y < margin && down.y + down.h <= canvasH - margin ? "bottom" : "top";
  }
  if (!others.some((o) => overlaps(up, o))) return "top";
  return downOff || others.some((o) => overlaps(down, o)) ? "top" : "bottom";
}
