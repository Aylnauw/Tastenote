import { describe, expect, it } from "vitest";
import { barAlign, barRect, bubbleFlips, overlaps, selectionHitsWidget, toScreen, barSide } from "./overlay";

describe("overlay geometry", () => {
  it("maps a flow rect to screen with the viewport transform", () => {
    expect(toScreen({ x: 10, y: 20, w: 100, h: 50 }, [5, 7, 0.5])).toEqual({ x: 10, y: 17, w: 50, h: 25 });
  });

  it("overlaps only when the rects share area", () => {
    expect(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(true);
    expect(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(false);
  });

  it("aligns the bar to the selection's edge near a canvas side", () => {
    expect(barAlign({ x: 400, y: 300, w: 100, h: 100 }, 900)).toBe("center");
    expect(barAlign({ x: 850, y: 300, w: 28, h: 28 }, 900)).toBe("end");
    expect(barAlign({ x: 10, y: 300, w: 28, h: 28 }, 900)).toBe("start");
    // A wider bar, the one with the colors, reaches the side sooner.
    expect(barAlign({ x: 60, y: 300, w: 140, h: 80 }, 900, undefined, 340)).toBe("start");
  });

  it("places the bar 36px above the selection, 180x34", () => {
    expect(barRect({ x: 400, y: 300, w: 100, h: 100 }, "center")).toEqual({ x: 360, y: 230, w: 180, h: 34 });
    expect(barRect({ x: 850, y: 300, w: 28, h: 28 }, "end")).toEqual({ x: 698, y: 230, w: 180, h: 34 });
  });

  it("flags a selection whose card or bar sits under the widget", () => {
    const widget = { x: 780, y: 64, w: 110, h: 170 };
    expect(selectionHitsWidget(null, widget, 900)).toBe(false);
    expect(selectionHitsWidget({ x: 100, y: 400, w: 184, h: 184 }, widget, 900)).toBe(false);
    expect(selectionHitsWidget({ x: 700, y: 150, w: 184, h: 184 }, widget, 900)).toBe(true); // card under it
    expect(selectionHitsWidget({ x: 640, y: 290, w: 184, h: 184 }, widget, 900)).toBe(true); // only the bar under it
  });

  it("flips the comment bubble when it would cross the right edge", () => {
    expect(bubbleFlips(700, 200, 6, 1000)).toBe(false);
    expect(bubbleFlips(800, 200, 6, 1000)).toBe(true);
  });
});

describe("barSide", () => {
  const sel = { x: 400, y: 300, w: 120, h: 100 };
  it("stays above when nothing is there", () => {
    expect(barSide(sel, [], 1200, 800)).toBe("top");
  });
  it("flips below when the bar would cover a card above and below is clear", () => {
    expect(barSide(sel, [{ x: 380, y: 200, w: 200, h: 60 }], 1200, 800)).toBe("bottom");
  });
  it("stays above when both sides are taken", () => {
    expect(barSide(sel, [{ x: 380, y: 200, w: 200, h: 60 }, { x: 380, y: 430, w: 200, h: 60 }], 1200, 800)).toBe("top");
  });
  it("flips below near the canvas top", () => {
    expect(barSide({ ...sel, y: 40 }, [], 1200, 800)).toBe("bottom");
  });
  it("stays above when below is under the toolbar", () => {
    expect(barSide({ ...sel, y: 600 }, [{ x: 380, y: 560, w: 200, h: 30 }], 1200, 800, 8, [{ x: 300, y: 720, w: 500, h: 60 }])).toBe("top");
  });
  it("flips below when above is under a panel", () => {
    expect(barSide(sel, [], 1200, 800, 8, [{ x: 0, y: 0, w: 1200, h: 280 }])).toBe("bottom");
  });
  it("flips below near the canvas top even over a card, so it stays on screen", () => {
    expect(barSide({ ...sel, y: 40 }, [{ x: 380, y: 170, w: 200, h: 60 }], 1200, 800)).toBe("bottom");
  });
});

describe("barSide when both sides are blocked", () => {
  it("prefers the side that stays on the canvas", () => {
    const sel = { x: 400, y: 10, w: 200, h: 40 };
    const tray = { x: 300, y: 60, w: 400, h: 200 };
    expect(barSide(sel, [], 1200, 800, undefined, [tray])).toBe("bottom");
  });
});
