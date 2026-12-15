import { describe, expect, it } from "vitest";
import { demoNodes } from "../demo";
import { nodeRect } from "./rects";
import { FIT_INSETS, fitViewport } from "./viewport";

const all = demoNodes.map((n) => nodeRect(demoNodes, n.id));

function inside(vp: { x: number; y: number; zoom: number }, view: { w: number; h: number }) {
  for (const r of all) {
    const l = r.x * vp.zoom + vp.x;
    const t = r.y * vp.zoom + vp.y;
    const rr = l + r.w * vp.zoom;
    const b = t + r.h * vp.zoom;
    expect(l).toBeGreaterThanOrEqual(FIT_INSETS.left - 0.01);
    expect(t).toBeGreaterThanOrEqual(FIT_INSETS.top - 0.01);
    expect(rr).toBeLessThanOrEqual(view.w - FIT_INSETS.right + 0.01);
    expect(b).toBeLessThanOrEqual(view.h - FIT_INSETS.bottom + 0.01);
  }
}

describe("fitViewport", () => {
  it("fits the demo into a 1280 canvas", () => {
    const view = { w: 744, h: 754 };
    const vp = fitViewport(all, view, FIT_INSETS);
    expect(vp.zoom).toBeLessThanOrEqual(1);
    inside(vp, view);
  });
  it("fits the demo into a 1440 canvas", () => {
    const view = { w: 904, h: 854 };
    const vp = fitViewport(all, view, FIT_INSETS);
    expect(vp.zoom).toBeLessThanOrEqual(1);
    inside(vp, view);
  });
  it("keeps zoom 1 for one small card", () => {
    const vp = fitViewport([{ x: 100, y: 100, w: 120, h: 80 }], { w: 744, h: 854 }, FIT_INSETS);
    expect(vp.zoom).toBe(1);
  });
  it("centres in the free area", () => {
    const vp = fitViewport([{ x: 0, y: 0, w: 100, h: 100 }], { w: 800, h: 600 }, { top: 0, right: 0, bottom: 0, left: 0 });
    expect(vp).toEqual({ x: 350, y: 250, zoom: 1 });
  });
});
