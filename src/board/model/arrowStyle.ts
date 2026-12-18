import type { Edge } from "@xyflow/react";
import { isHex } from "./color";
import { ARROW_DASHES, ARROW_PATHS, INK_COLORS, STROKE_WIDTHS, type ArrowLook, type ArrowStyle } from "../types";

const DEFAULTS: ArrowLook = { path: "curved", color: "white", weight: "thin", dash: "solid" };
const VALUES: { [K in keyof ArrowLook]: readonly ArrowLook[K][] } = { path: ARROW_PATHS, color: INK_COLORS, weight: STROKE_WIDTHS, dash: ARROW_DASHES };
const KEYS = Object.keys(DEFAULTS) as (keyof ArrowLook)[];

/** Style fields read from stored data; anything unknown or default is dropped. */
export function readArrowStyle(raw: Record<string, unknown> | undefined): ArrowStyle {
  const known = KEYS.filter((k) => raw?.[k] !== DEFAULTS[k] && ((VALUES[k] as readonly unknown[]).includes(raw?.[k]) || (k === "color" && isHex(raw?.[k]))));
  return Object.fromEntries(known.map((k) => [k, raw![k]]));
}

/** An arrow's look in full values. */
export const arrowLook = (e: Pick<Edge, "data">): ArrowLook => ({ ...DEFAULTS, ...readArrowStyle(e.data) });

/** What the arrows have in common; a field they differ in is left out. */
export function sharedLook(edges: Edge[]): ArrowStyle {
  if (edges.length === 0) return {};
  const [first, ...rest] = edges.map(arrowLook);
  return Object.fromEntries(KEYS.filter((k) => rest.every((l) => l[k] === first[k])).map((k) => [k, first[k]]));
}

/** Changes the look of the arrows `which` picks; a value equal to its default is removed, not stored. */
export function setArrowStyle(edges: Edge[], which: (e: Edge) => boolean, patch: ArrowStyle): Edge[] {
  return edges.map((e) => {
    if (!which(e)) return e;
    const other = Object.entries(e.data ?? {}).filter(([k]) => !(KEYS as string[]).includes(k));
    const data = { ...Object.fromEntries(other), ...readArrowStyle({ ...arrowLook(e), ...patch }) };
    const { data: _old, ...rest } = e;
    return Object.keys(data).length > 0 ? { ...rest, data } : rest;
  });
}
