import { describe, expect, it } from "vitest";
import { demoEdges, demoNodes } from "./demo";
import { frameBounds, thumbSize } from "./geometry";
import type { MediaData } from "./types";

describe("demo board", () => {
  it("has unique node ids", () => {
    const ids = demoNodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps the agreed node order", () => {
    expect(demoNodes.map((n) => n.id)).toEqual(["frame", "hvid", "vid", "img", "memo", "psd", "link", "comment"]);
  });

  it("points every parentId at the frame, listed before its children", () => {
    demoNodes.forEach((n, i) => {
      if (!n.parentId) return;
      expect(n.parentId).toBe("frame");
      expect(demoNodes.findIndex((p) => p.id === n.parentId)).toBeLessThan(i);
    });
  });

  it("connects vid to memo with an elbow edge", () => {
    expect(demoEdges[0]).toMatchObject({ id: "vid-memo", source: "vid", target: "memo", type: "elbow" });
  });

  it("sizes the frame to its children thumbs plus 22px", () => {
    const frame = demoNodes.find((n) => n.id === "frame")!;
    const kids = demoNodes.filter((n) => n.parentId === "frame");
    const rects = kids.map((n) => ({
      x: frame.position.x + n.position.x,
      y: frame.position.y + n.position.y,
      ...thumbSize(n.data as MediaData),
    }));
    const b = frameBounds(rects, 22);
    expect(frame.position).toEqual({ x: b.x, y: b.y });
    expect(frame.width).toBe(b.w);
    expect(frame.height).toBe(b.h);
  });

  it("starts with only vid selected", () => {
    expect(demoNodes.filter((n) => n.selected).map((n) => n.id)).toEqual(["vid"]);
  });

  it("shows Steal and Skip pins, and no Like, Dislike or reason", () => {
    const media = demoNodes.filter((n) => n.type === "media").map((n) => n.data as MediaData);
    expect(media.flatMap((d) => d.pins ?? []).map((p) => p.kind)).toEqual(expect.arrayContaining(["steal", "skip"]));
    expect(media.every((d) => d.verdict === null && !d.reason)).toBe(true);
  });
});
