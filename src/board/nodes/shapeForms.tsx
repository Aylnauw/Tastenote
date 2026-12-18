import type { ShapeForm } from "../types";

/** Five-pointed star, points on a circle of 50 around the middle, inner radius 21. */
const STAR = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 === 0 ? 50 : 21;
  const a = -Math.PI / 2 + (i * Math.PI) / 5;
  return `${(50 + r * Math.cos(a)).toFixed(1)},${(52 + r * Math.sin(a)).toFixed(1)}`;
}).join(" ");

/** Each outline in a 100 × 100 box, stretched to the shape's size. `rect` has none: its border is CSS. */
export const FORM_PATH: Record<Exclude<ShapeForm, "rect">, string> = {
  ellipse: "M50 0A50 50 0 1 1 50 100A50 50 0 1 1 50 0Z",
  diamond: "M50 0L100 50L50 100L0 50Z",
  triangle: "M50 0L100 100H0Z",
  hexagon: "M25 0H75L100 50L75 100H25L0 50Z",
  star: `M${STAR}Z`,
  arrow: "M0 28H62V0L100 50L62 100V72H0Z",
  bubble: "M10 0H90Q100 0 100 10V64Q100 74 90 74H42L22 100L26 74H10Q0 74 0 64V10Q0 0 10 0Z",
};

/** Words keep inside the outline: room left at each side, in shares of the shape. */
export const FORM_INSET: Record<ShapeForm, { x: number; top: number; bottom: number }> = {
  rect: { x: 0, top: 0, bottom: 0 },
  ellipse: { x: 0.15, top: 0.15, bottom: 0.15 },
  diamond: { x: 0.25, top: 0.25, bottom: 0.25 },
  triangle: { x: 0.25, top: 0.45, bottom: 0.04 },
  hexagon: { x: 0.18, top: 0.08, bottom: 0.08 },
  star: { x: 0.3, top: 0.36, bottom: 0.22 },
  arrow: { x: 0.06, top: 0.28, bottom: 0.28 },
  bubble: { x: 0.05, top: 0.04, bottom: 0.3 },
};

/** The outline of a shape that is not a box, drawn behind its words. */
export function ShapeOutline({ form }: { form: Exclude<ShapeForm, "rect"> }) {
  return (
    <svg className="shape-outline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={FORM_PATH[form]} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The small picture of a form in the toolbar and the right panel. */
export function FormIcon({ form }: { form: ShapeForm }) {
  return (
    <svg className="form-icon" viewBox="-6 -6 112 112" aria-hidden="true">
      {form === "rect" ? <rect x="0" y="8" width="100" height="84" rx="14" /> : <path d={FORM_PATH[form]} transform={form === "triangle" || form === "star" ? undefined : "translate(0 4) scale(1 .92)"} />}
    </svg>
  );
}
