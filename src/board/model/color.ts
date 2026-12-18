// Custom colors (1.1.5): any "#RRGGBB" may stand where a named note, ink or arrow color did.

import type { CSSProperties } from "react";

export type Hex = `#${string}`;

/** "#RRGGBB", upper case: the one form a custom color is stored in. */
export const isHex = (v: unknown): v is Hex => typeof v === "string" && /^#[0-9A-F]{6}$/.test(v);

/** What was typed, as "#RRGGBB": takes "#abc", "abc", "aabbcc" and "#AaBbCc"; null for anything else. */
export function toHex(input: string): Hex | null {
  const s = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(s)) return `#${[...s].map((c) => c + c).join("").toUpperCase()}`;
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s.toUpperCase()}`;
  return null;
}

/** Relative luminance (WCAG) of "#RRGGBB". */
export function luminance(hex: Hex): number {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

/** Words on this color: dark or light, whichever reads better. */
export function textOn(hex: Hex): "dark" | "light" {
  const l = luminance(hex);
  // Contrast against near-black (#1F1F1F, L .0137) and white.
  return (l + 0.05) / (0.0137 + 0.05) >= (1 + 0.05) / (l + 0.05) ? "dark" : "light";
}

/** Class and style for an ink color (text, shape lines, pen, arrow): a name has its class, a hex sets --ink. */
export function inkLook(ink: string | undefined): { className?: string; style?: CSSProperties } {
  if (!ink) return {};
  if (isHex(ink)) return { className: "ink-custom", style: { "--ink": ink } as CSSProperties };
  return { className: `ink-${ink}` };
}

const PALETTE_KEY = "tastenote.palette";
/** Old name of the same list (1.1.5 builds before the palette). */
const RECENT_KEY = "tastenote.customColors";
export const PALETTE_MAX = 16;

type Get = Pick<Storage, "getItem">;
type GetSet = Pick<Storage, "getItem" | "setItem">;

/** The user's own palette: colors they picked or took from a picture, newest first, kept on this Mac. */
export function paletteColors(store: Get | undefined = globalThis.localStorage): Hex[] {
  try {
    const raw = JSON.parse(store?.getItem(PALETTE_KEY) ?? store?.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? [...new Set(raw.filter(isHex))].slice(0, PALETTE_MAX) : [];
  } catch {
    return [];
  }
}

function savePalette(next: Hex[], store: GetSet | undefined): Hex[] {
  try {
    store?.setItem(PALETTE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or off: the color still applies, it is only not kept.
  }
  return next;
}

/** Puts colors first in the palette (the first of `hexes` first), keeping at most sixteen. */
export function addToPalette(hexes: Hex | Hex[], store: GetSet | undefined = globalThis.localStorage): Hex[] {
  const add = Array.isArray(hexes) ? hexes : [hexes];
  return savePalette([...new Set([...add, ...paletteColors(store)])].slice(0, PALETTE_MAX), store);
}

/** Takes a color out of the palette; items already in that color keep it. */
export function removeFromPalette(hex: Hex, store: GetSet | undefined = globalThis.localStorage): Hex[] {
  return savePalette(paletteColors(store).filter((c) => c !== hex), store);
}

/** Squared distance of two colors, in RGB. */
const dist = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * The main colors of a picture's pixels (RGBA, as a canvas gives them): pixels are counted in
 * boxes of 16 levels a channel, and the fullest boxes that are not near one already taken win.
 */
export function mainColors(px: ArrayLike<number>, count = 6): Hex[] {
  const boxes = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const box = boxes.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    box.n += 1; box.r += r; box.g += g; box.b += b;
    boxes.set(key, box);
  }
  const ranked = [...boxes.values()].sort((a, b) => b.n - a.n).map((x) => [x.r / x.n, x.g / x.n, x.b / x.n].map(Math.round));
  const picked: number[][] = [];
  // Far enough apart to read as different colors (about 40 levels).
  for (const c of ranked) {
    if (picked.length >= count) break;
    if (picked.every((p) => dist(p, c) > 1600)) picked.push(c);
  }
  return picked.map((c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}` as Hex);
}
