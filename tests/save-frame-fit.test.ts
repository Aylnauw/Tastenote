import { describe, expect, it } from "vitest";
import { saveFrameFit } from "../src/video/stills";

describe("Save frame on the picture", () => {
  it("shows its words where they fit beside the frame counter", () => {
    expect(saveFrameFit(360, "F 0000 / 0900")).toBe("full");
  });
  it("is its icon alone on a narrower card", () => {
    expect(saveFrameFit(220, "F 00000 / 18000")).toBe("icon");
  });
  it("stays off a card with no room beside the counter", () => {
    expect(saveFrameFit(120, "F 0000 / 0900")).toBeNull();
  });
  it("needs no room for a counter the card does not have", () => {
    expect(saveFrameFit(150, null)).toBe("full");
  });
});
