import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, setRangeEnd, stepRate, videoPrefs, wrapTo } from "./prefs";

describe("video speed", () => {
  it("steps through 0.25, 0.5, 1 and 2, staying at the ends", () => {
    expect(stepRate(1, 1)).toBe(2);
    expect(stepRate(2, 1)).toBe(2);
    expect(stepRate(1, -1)).toBe(0.5);
    expect(stepRate(0.25, -1)).toBe(0.25);
  });
});

describe("loop range", () => {
  it("sets In and Out, moving the other end when they cross", () => {
    expect(setRangeEnd(null, "in", 2, 10)).toEqual([2, 10]);
    expect(setRangeEnd([2, 10], "out", 5, 10)).toEqual([2, 5]);
    expect(setRangeEnd([2, 5], "in", 7, 10)).toEqual([7, 10]);
    expect(setRangeEnd([7, 10], "out", 3, 10)).toEqual([0, 3]);
  });
  it("is none when shorter than a frame", () => {
    expect(setRangeEnd(null, "out", 0, 10)).toBeNull();
  });
  it("goes back to In past Out, or before In; plays on inside", () => {
    expect(wrapTo(5.2, 10, { loop: false, range: [2, 5] })).toBe(2);
    expect(wrapTo(1, 10, { loop: false, range: [2, 5] })).toBe(2);
    expect(wrapTo(3, 10, { loop: false, range: [2, 5] })).toBeNull();
  });
  it("loops the whole video only when Loop is on", () => {
    expect(wrapTo(10, 10, { loop: true, range: null })).toBe(0);
    expect(wrapTo(10, 10, { loop: false, range: null })).toBeNull();
    expect(wrapTo(4, 10, { loop: true, range: null })).toBeNull();
  });
});

describe("prefs store", () => {
  it("keeps each card's settings and tells who listens", () => {
    let told = 0;
    const stop = videoPrefs.subscribe(() => told++);
    expect(videoPrefs.get("v1")).toBe(DEFAULT_PREFS);
    videoPrefs.set("v1", { rate: 0.5 });
    videoPrefs.set("v1", { sound: true });
    expect(videoPrefs.get("v1")).toEqual({ ...DEFAULT_PREFS, rate: 0.5, sound: true });
    expect(videoPrefs.get("v2")).toBe(DEFAULT_PREFS);
    stop();
    videoPrefs.set("v1", { loop: true });
    expect(told).toBe(2);
  });
});
