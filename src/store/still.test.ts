import { describe, expect, it } from "vitest";
import { stillExtra, stillName } from "./still";

describe("a still's name and md", () => {
  it("names it by the video and the time", () => {
    expect(stillName("moon studio walkthrough.mp4", 13.4)).toBe("moon studio walkthrough at 0m13.40s.png");
    expect(stillName("겨울 문구점.mov", 0)).toBe("겨울 문구점 at 0m00.00s.png");
    expect(stillName("long.webm", 3723.456)).toBe("long at 1h02m03.46s.png");
  });
  it("keeps the name short enough for the disk", () => {
    const name = stillName(`${"가".repeat(120)}.mp4`, 1);
    expect(new TextEncoder().encode(name).length).toBeLessThan(220);
    expect(name.endsWith(" at 0m01.00s.png")).toBe(true);
  });
  it("writes the video and the time", () => {
    expect(stillExtra('a "b".mp4', 13.40004)).toEqual(['frame_of: "a \\"b\\".mp4"', "frame_time: 13.4"]);
  });
});
