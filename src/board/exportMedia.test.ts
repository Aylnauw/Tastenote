import { describe, expect, it } from "vitest";
import { exportFormats, exportName, exportProblem } from "./exportMedia";

describe("export formats", () => {
  it("offers the original first, then conversions, without repeating the original", () => {
    expect(exportFormats({ kind: "Image", file: "Poster.png" }).map((f) => f.ext)).toEqual(["png", "jpg", "tiff"]);
    expect(exportFormats({ kind: "Image", file: "a.JPEG" }).map((f) => f.ext)).toEqual(["jpeg", "png", "tiff"]);
    expect(exportFormats({ kind: "Video", file: "Clip.mp4" }).map((f) => f.ext)).toEqual(["mp4", "mov", "gif", "mp3", "wav"]);
    expect(exportFormats({ kind: "Audio", file: "Tone.mp3" }).map((f) => f.ext)).toEqual(["mp3", "m4a", "wav"]);
  });
  it("offers nothing for a link", () => {
    expect(exportFormats({ kind: "Link", file: "slow-type.md" })).toEqual([]);
  });
  it("names the file by the card's name and the chosen format", () => {
    expect(exportName({ name: "Clip.mp4", file: "Clip.mp4" }, "gif")).toBe("Clip.gif");
    expect(exportName({ name: "", file: "a.b.png" }, "jpg")).toBe("a.b.jpg");
  });
  it("explains a missing ffmpeg", () => {
    expect(exportProblem("no-ffmpeg")).toMatch(/brew install ffmpeg/);
  });
});
