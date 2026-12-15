import { describe, expect, it } from "vitest";
import { placeCard, spread, wholeX } from "./place";

const size = { w: 248, h: 180 };
// The board between the panels of a 1280x800 window.
const area = { x: 256, y: 8, w: 736, h: 690 };
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (p: { x: number; y: number }) => p.x >= area.x && p.y >= area.y && p.x + size.w <= area.x + area.w && p.y + size.h <= area.y + area.h;
const check = (pic: { x: number; y: number; w: number; h: number }) => {
  const p = placeCard(pic, pic.y + pic.h / 2, area, size);
  const at = { x: p.x + p.pan.x, y: p.y + p.pan.y };
  return { ...p, clear: !overlaps({ ...at, ...size }, { ...pic, x: pic.x + p.pan.x, y: pic.y + p.pan.y }), inside: inside(at) };
};

describe("where the open pin card goes", () => {
  it("sits right of the picture, level with the pin", () => {
    expect(placeCard({ x: 300, y: 200, w: 200, h: 250 }, 300, area, size)).toEqual({ x: 518, y: 280, pan: { x: 0, y: 0 } });
  });

  it("stays on the board and off the picture near every edge", () => {
    for (const pic of [
      { x: 760, y: 200, w: 200, h: 250 }, // at the right panel
      { x: 260, y: 200, w: 200, h: 250 }, // at the left panel
      { x: 300, y: 620, w: 200, h: 70 }, // at the toolbar
      { x: 400, y: 100, w: 450, h: 254 }, // wide: under it
      { x: 400, y: 440, w: 450, h: 254 }, // wide and low: above it
    ]) expect(check(pic), JSON.stringify(pic)).toMatchObject({ clear: true, inside: true, pan: { x: 0, y: 0 } });
  });

  it("moves the board just enough when no side has room but the two fit together", () => {
    const got = check({ x: 450, y: 150, w: 420, h: 500 });
    expect(got).toMatchObject({ clear: true, inside: true });
    expect(got.pan).not.toEqual({ x: 0, y: 0 });
  });

  it("keeps away from the spot when the picture is bigger than the board", () => {
    const pic = { x: 100, y: -100, w: 1200, h: 1000 };
    const p = placeCard(pic, 120, area, size);
    expect(inside(p)).toBe(true);
    expect(p.pan).toEqual({ x: 0, y: 0 });
    expect(p.y).toBeGreaterThan(400);
  });
});

describe("a side that covers no other card", () => {
  const pic = { x: 540, y: 200, w: 160, h: 200 };
  it("is taken before one that does", () => {
    expect(placeCard(pic, 300, area, size, [{ x: 740, y: 220, w: 200, h: 120 }]).x).toBe(540 - 18 - 248);
  });
  it("else the first side with room is kept", () => {
    const everywhere = [{ x: 256, y: 8, w: 736, h: 690 }];
    expect(placeCard(pic, 300, area, size, everywhere).x).toBe(540 + 160 + 18);
  });
});

describe("marks that would hide each other", () => {
  const gap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  it("are set apart, the first one staying put", () => {
    const [a, b, c, d] = spread([{ x: 100, y: 100 }, { x: 104, y: 103 }, { x: 100, y: 100 }, { x: 300, y: 300 }], 13);
    expect([a, d]).toEqual([{ x: 100, y: 100 }, { x: 300, y: 300 }]);
    for (const [p, q] of [[a, b], [a, c], [b, c]]) expect(gap(p, q)).toBeGreaterThanOrEqual(12.99);
    expect(gap(b, { x: 104, y: 103 })).toBeLessThanOrEqual(26);
  });
});

describe("whole-card marks above a selected card", () => {
  it("start 20 px in, 20 px apart, on a card with room", () => {
    expect([0, 1].map((i) => wholeX(i, 2, 300))).toEqual([20, 40]);
  });
  it("end short of the connection dot at the middle of a narrow card", () => {
    const xs = [0, 1, 2].map((i) => wholeX(i, 3, 60));
    expect(xs[2]).toBe(60 / 2 - 18);
    expect(xs[1]).toBeLessThan(xs[2] - 12);
    expect(xs[0]).toBeLessThan(xs[1] - 12);
  });
});
