import { describe, expect, it } from "vitest";
import { demoEdges, demoNodes } from "./demo";
import { boardSummary, captionMeta, formatBytes, inspectorView, linkTitle, mediaFacts, showsOriginal } from "./inspector";
import type { BoardNode, MediaData } from "./types";

describe("boardSummary", () => {
  it("counts media cards and their pins, a copying card's none", () => {
    const pins = demoNodes.reduce((sum, n) => sum + (n.type === "media" ? (n.data.pins?.length ?? 0) : 0), 0);
    expect(boardSummary(demoNodes)).toEqual({ cards: 5, pins });
    const copying = { id: "c", type: "media", position: { x: 0, y: 0 }, data: { kind: "Image", name: "c", file: "c.jpg", src: "", tw: 100, ar: 1, verdict: null, copying: "t" } } as unknown as BoardNode;
    expect(boardSummary([...demoNodes, copying])).toEqual({ cards: 6, pins });
  });
});

describe("inspectorView", () => {
  it("one media node is a card", () => {
    expect(inspectorView(demoNodes, demoEdges, ["vid"]).kind).toBe("card");
  });
  it("one non-media node is an item", () => {
    expect(inspectorView(demoNodes, demoEdges, ["memo"])).toMatchObject({ kind: "item", type: "Memo" });
  });
  it("one connector is an item named by its ends", () => {
    expect(inspectorView(demoNodes, demoEdges, ["vid-memo"])).toEqual({
      kind: "item",
      type: "Connector",
      label: "what-if-gravity-reversed.mp4 → Title lands in 0.3 s. Steal the overshoot on the type, skip the camera shake.",
    });
  });
  it("none or several is the summary", () => {
    expect(inspectorView(demoNodes, demoEdges, []).kind).toBe("summary");
  });
});

describe("inspectorView with several selected", () => {
  const mk = (id: string) => ({ id, type: "media", position: { x: 0, y: 0 }, data: { kind: "Image", name: id, file: `${id}.jpg`, src: "", tw: 100, ar: 1, verdict: "like" } }) as unknown as BoardNode;
  const memo = { id: "m", type: "memo", position: { x: 0, y: 0 }, data: { text: "t" } } as unknown as BoardNode;

  it("reads as N selected, whatever is among them", () => {
    expect(inspectorView([mk("a"), mk("b"), memo], [], ["a", "b", "m"])).toEqual({ kind: "many", ids: ["a", "b", "m"] });
    expect(inspectorView(demoNodes, demoEdges, ["vid", "vid-memo"])).toMatchObject({ kind: "many" });
  });
});

const card = (d: Partial<MediaData>): MediaData => ({ kind: "Image", name: "a.jpg", file: "a.jpg", src: "", tw: 100, ar: 1, verdict: null, ...d });

describe("formatBytes", () => {
  it("whole KB, one decimal MB", () => {
    expect(formatBytes(56_000)).toBe("56 KB");
    expect(formatBytes(56_400)).toBe("56 KB");
    expect(formatBytes(300)).toBe("1 KB");
    expect(formatBytes(1_234_567)).toBe("1.2 MB");
    expect(formatBytes(25_500_000)).toBe("25.5 MB");
  });
});

describe("mediaFacts", () => {
  it("shows only what is known: pixels, file size, added", () => {
    expect(mediaFacts(card({}))).toEqual([]);
    expect(mediaFacts(card({ px: { w: 1080, h: 1920 }, bytes: 56_000, added: "2026-12-08" }))).toEqual([
      ["Size", "1080×1920"],
      ["File", "56 KB"],
      ["Added", "2026-12-08"],
    ]);
    expect(mediaFacts(card({ bytes: 2_000_000 }))).toEqual([["File", "2.0 MB"]]);
  });
  it("a video with info adds Length and fps after Size", () => {
    const video = { frames: 372, fps: 30, duration: 12.4, variable: false };
    expect(mediaFacts(card({ kind: "Video", px: { w: 1080, h: 1920 }, bytes: 56_000, added: "d", video }))).toEqual([
      ["Size", "1080×1920"],
      ["Length", "0:12"],
      ["fps", "30"],
      ["File", "56 KB"],
      ["Added", "d"],
    ]);
    expect(mediaFacts(card({ kind: "Image", video }))).toEqual([]);
  });
  it("a link shows no pixel size (its image is only a preview)", () => {
    expect(mediaFacts(card({ kind: "Link", px: { w: 10, h: 10 }, added: "d" }))).toEqual([["Added", "d"]]);
  });
});

describe("captionMeta", () => {
  it("kind and pixels when known", () => {
    expect(captionMeta(card({ kind: "Video", px: { w: 1080, h: 1920 } }))).toBe("Video · 1080×1920");
    expect(captionMeta(card({ kind: "PSD" }))).toBe("PSD");
  });
  it("the demo link has no source, so its caption is just Link", () => {
    const link = demoNodes.find((n) => n.id === "link")!;
    expect(captionMeta(link.data as MediaData)).toBe("Link");
  });
  it("a link shows the domain of its source", () => {
    expect(captionMeta(card({ kind: "Link", source: "https://www.instagram.com/p/abc" }))).toBe("Link");
    expect(captionMeta(card({ kind: "Link", source: "vimeo.com/123" }))).toBe("Link");
    expect(captionMeta(card({ kind: "Link" }))).toBe("Link");
  });
});

describe("showsOriginal", () => {
  const d = (kind: MediaData["kind"], file: string) => ({ kind, file }) as MediaData;
  it("an image card shows its original, so its picture size is the source size", () => {
    expect(showsOriginal(d("Image", "a.png"))).toBe(true);
  });
  it("a video, PSD or AI card shows a Quick Look preview, whose size is not the source's", () => {
    expect(showsOriginal(d("Video", "a.mp4"))).toBe(false);
    expect(showsOriginal(d("PSD", "a.psd"))).toBe(false);
    expect(showsOriginal(d("AI", "a.ai"))).toBe(false);
  });
  it("a demo seed whose original is an image shows itself", () => {
    expect(showsOriginal(d("Video", "what-if-gravity-reversed.jpg"))).toBe(true);
  });
});

describe("linkTitle", () => {
  const link = (d: Partial<MediaData>): MediaData => ({ kind: "Link", name: "x", file: "x.md", src: "", tw: 200, ar: 0.75, verdict: null, ...d });
  it("is domain/path of the source, no scheme, www, query or trailing slash", () => {
    expect(linkTitle(link({ source: "https://www.instagram.com/p/abc123/?igsh=x" }))).toBe("instagram.com/p/abc123");
    expect(linkTitle(link({ source: "https://example.com/#top" }))).toBe("example.com");
  });
  it("decodes the path and falls back to the name for a blank source", () => {
    expect(linkTitle(link({ source: "https://ko.wikipedia.org/wiki/%EB%AC%B4%EB%93%9C%EB%B3%B4%EB%93%9C" }))).toBe("ko.wikipedia.org/wiki/무드보드");
    expect(linkTitle(link({ source: "https://a.com/%E0%A4%A" }))).toBe("a.com/%E0%A4%A");
    expect(linkTitle(link({ source: "   ", name: "notes" }))).toBe("notes");
  });
  it("is the name without a source", () => {
    expect(linkTitle(link({ name: "notes" }))).toBe("notes");
  });
  it("caption meta of a link is just Link", () => {
    expect(captionMeta(link({ source: "https://example.com/a" }))).toBe("Link");
  });
});

it("several non-card items read as N selected", () => {
  const m = (id: string) => ({ id, type: "memo", position: { x: 0, y: 0 }, selected: true, data: { text: "", author: "A", look: "shape" } }) as never;
  expect(inspectorView([m("a"), m("b")], [], ["a", "b"])).toEqual({ kind: "many", ids: ["a", "b"] });
});
