import type { Viewport } from "@xyflow/react";
import type { Rect } from "../geometry";

export type Insets = { top: number; right: number; bottom: number; left: number };

// Right: inbox card 24+96+32. Bottom: toolbar 37 + 20 gap + slack.
export const FIT_INSETS: Insets = { top: 56, right: 152, bottom: 96, left: 56 };

/** Viewport that fits the bounding box of rects in the area left after insets, centred there. */
export function fitViewport(
  rects: Rect[],
  view: { w: number; h: number },
  insets: Insets,
  maxZoom = 1,
  minZoom = 0.25,
): Viewport {
  const areaW = view.w - insets.left - insets.right;
  const areaH = view.h - insets.top - insets.bottom;
  if (rects.length === 0) return { x: insets.left + areaW / 2, y: insets.top + areaH / 2, zoom: 1 };
  const l = Math.min(...rects.map((r) => r.x));
  const t = Math.min(...rects.map((r) => r.y));
  const r = Math.max(...rects.map((q) => q.x + q.w));
  const b = Math.max(...rects.map((q) => q.y + q.h));
  const bw = r - l;
  const bh = b - t;
  const fit = Math.min(bw > 0 ? areaW / bw : Infinity, bh > 0 ? areaH / bh : Infinity);
  const zoom = Math.max(minZoom, Math.min(maxZoom, fit));
  return {
    zoom,
    x: insets.left + (areaW - bw * zoom) / 2 - l * zoom,
    y: insets.top + (areaH - bh * zoom) / 2 - t * zoom,
  };
}
