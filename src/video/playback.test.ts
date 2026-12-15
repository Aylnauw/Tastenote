import { describe, expect, it } from "vitest";
import { badgeText, fpsText, frameOf, lengthText, sameFrame, scrubFrame, timeOf } from "./playback";

describe("frame math", () => {
  it("frameOf rounds and clamps", () => {
    expect(frameOf(0.5, 30, 30)).toBe(15);
    expect(frameOf(9, 30, 30)).toBe(29);
    expect(frameOf(-1, 30, 30)).toBe(0);
  });
  it("timeOf sits just inside the frame and round-trips", () => {
    expect(timeOf(15, 30)).toBeCloseTo(0.501, 6);
    for (const fps of [24, 29.97, 30, 60]) for (let f = 0; f < fps; f++) expect(frameOf(timeOf(f, fps), fps, Math.ceil(fps))).toBe(f);
    expect(frameOf(timeOf(41, 60), 60, 60)).toBe(41);
  });
  it("scrubFrame maps x on the bar and clamps both ends", () => {
    expect(scrubFrame(-5, 200, 30)).toBe(0);
    expect(scrubFrame(200, 200, 30)).toBe(29);
    expect(scrubFrame(500, 200, 30)).toBe(29);
    expect(scrubFrame(100, 200, 30)).toBe(15);
  });
});

describe("text", () => {
  it("badgeText pads to four digits", () => {
    expect(badgeText(12, 372)).toBe("F 0012 / 372");
    expect(badgeText(12345, 20000)).toBe("F 12345 / 20000");
  });
  it("fpsText", () => {
    expect(fpsText({ frames: 300, fps: 29.97, duration: 10.01, variable: false })).toBe("29.97");
    expect(fpsText({ frames: 300, fps: 30, duration: 10, variable: false })).toBe("30");
    expect(fpsText({ frames: 300, fps: 30, duration: 10, variable: true })).toBe("30 avg");
  });
  it("lengthText", () => {
    expect(lengthText(12.4)).toBe("0:12");
    expect(lengthText(3903)).toBe("1:05:03");
  });
});

describe("sameFrame", () => {
  it("is true within a frame's presentation time, false for its neighbour at 120 fps", () => {
    expect(sameFrame(2.4, 2.4000001)).toBe(true);
    expect(sameFrame(0.5, 0.5 + 1 / 120)).toBe(false);
  });
});
