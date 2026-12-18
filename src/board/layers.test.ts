import { describe, expect, it } from "vitest";
import { demoEdges, demoNodes } from "./demo";
import type { BoardNode } from "./types";
import { buildLayerTree, keepRows, type LayerRow, nodeAriaLabel, nodeRow, splitTail, visibleRows } from "./layers";

const rows = buildLayerTree(demoNodes, demoEdges, 1);
const memoText = "Title lands in 0.3 s. Steal the overshoot on the type, skip the camera shake.";

describe("buildLayerTree", () => {
  it("lists labels in the mockup order", () => {
    expect(rows.map((r) => r.label)).toEqual([
      "Opener ideas", "Opus 5.5 Reel.mp4", "what-if-gravity-reversed.mp4", "APC_0057.jpg",
      memoText, "what-if-gravity-reverse… → Title lands in 0.3 s. S…", "Liquid.psd", "Golden Hour, post 1", "Aylyn: Cut two frames earlier?", "Inbox",
    ]);
  });

  it("sets depth, parent, icon and inbox count", () => {
    expect(rows.map((r) => r.depth)).toEqual([1, 2, 2, 2, 1, 1, 1, 1, 1, 1]);
    expect(rows[1].parentId).toBe("frame");
    expect(rows[4].parentId).toBeUndefined();
    expect(rows.map((r) => r.icon)).toEqual([
      "frame", "video", "video", "image", "memo", "connector", "file", "link", "comment", "inbox",
    ]);
    expect(rows[5]).toMatchObject({ id: "vid-memo", kind: "edge" });
    expect(rows[9]).toMatchObject({ kind: "inbox", count: 1 });
  });

  it("has no Inbox row when nothing waits", () => {
    expect(buildLayerTree(demoNodes, demoEdges, 0).some((r) => r.kind === "inbox")).toBe(false);
  });
});

describe("nested tree", () => {
  const inner: BoardNode = { id: "in", type: "frame", parentId: "frame", position: { x: 5, y: 5 }, width: 50, height: 50, data: { title: "Inner" } };
  const deep: BoardNode = { id: "deep", type: "media", parentId: "in", position: { x: 1, y: 1 }, data: (demoNodes.find((n) => n.id === "psd") as Extract<BoardNode, { type: "media" }>).data };
  const note: BoardNode = { id: "note", type: "comment", parentId: "deep", position: { x: 1, y: 1 }, data: { author: "A", text: "hi" } };
  const nodes = [...demoNodes, inner, deep, note];
  const tree = buildLayerTree(nodes, demoEdges, 1);

  it("puts frame, inner frame, card and its comment at depth 1 to 4", () => {
    const at = (id: string) => tree.find((r) => r.id === id)!;
    expect([at("frame").depth, at("in").depth, at("deep").depth, at("note").depth]).toEqual([1, 2, 3, 4]);
    const order = tree.map((r) => r.id);
    expect(order.indexOf("in")).toBeLessThan(order.indexOf("deep"));
    expect(order.indexOf("deep") + 1).toBe(order.indexOf("note"));
  });

  it("hides every descendant of a collapsed frame", () => {
    const ids = visibleRows(tree, new Set(["frame"]), [], []).rows.map((r) => r.id);
    expect(ids).not.toContain("deep");
    expect(ids).not.toContain("note");
  });

  it("expands all collapsed ancestors of a newly selected row", () => {
    const out = visibleRows(tree, new Set(["frame", "in"]), ["note"], []);
    expect(out.collapsed.size).toBe(0);
    expect(out.rows.map((r) => r.id)).toContain("note");
  });
});

describe("visibleRows", () => {
  it("hides children of a collapsed frame", () => {
    const out = visibleRows(rows, new Set(["frame"]), [], []);
    const ids = out.rows.map((r) => r.id);
    expect(ids).not.toContain("hvid");
    expect(ids).not.toContain("vid");
    expect(ids).not.toContain("img");
    expect(ids).toContain("frame");
  });

  it("expands the parent of a newly selected row", () => {
    const out = visibleRows(rows, new Set(["frame"]), ["vid"], []);
    expect(out.rows.map((r) => r.id)).toContain("vid");
    expect(out.collapsed.has("frame")).toBe(false);
  });

  it("keeps a manual collapse while the selection is unchanged", () => {
    const c = new Set(["frame"]);
    const out = visibleRows(rows, c, ["vid"], ["vid"]);
    expect(out.collapsed).toBe(c);
    expect(out.rows.map((r) => r.id)).not.toContain("vid");
  });

  it("expands when the selection moves to a child", () => {
    const out = visibleRows(rows, new Set(["frame"]), ["img"], ["vid"]);
    expect(out.collapsed.has("frame")).toBe(false);
    expect(out.rows.map((r) => r.id)).toContain("img");
  });

  it("returns the same set when nothing changes", () => {
    const c = new Set(["frame"]);
    expect(visibleRows(rows, c, [], []).collapsed).toBe(c);
  });
});

describe("splitTail", () => {
  it("keeps the last 12 characters, extension included, as the tail", () => {
    expect(splitTail("2026-12-09 22.31.04.mov")).toEqual(["2026-12-09 ", "22.31.04.mov"]);
  });
  it("collapses newlines and runs of whitespace of a multi-line memo", () => {
    expect(splitTail("first line\n\n  second   line, long")).toEqual(["first line second line, long", ""]);
  });
  it("leaves a short label whole", () => {
    expect(splitTail("short.mov")).toEqual(["", "short.mov"]);
    expect(splitTail("123456789012")).toEqual(["123456789012", ""]);
  });
});

describe("names for empty items and screen readers", () => {
  const memo = (text: string, look?: "text" | "shape" | "emoji"): BoardNode => ({ id: "m", type: "memo", position: { x: 0, y: 0 }, data: { text, author: "A", ...(look ? { look } : {}) } } as BoardNode);
  it("calls an empty shape, text or memo by its kind in the tree", () => {
    expect(nodeRow(memo("", "shape"), 1).label).toBe("Shape");
    expect(nodeRow(memo("  ", "text"), 1).label).toBe("Text");
    expect(nodeRow(memo(""), 1).label).toBe("Memo");
    expect(nodeRow(memo("hi", "shape"), 1).label).toBe("hi");
  });
  it("says what a card is and how many pins it has, never a verdict", () => {
    const vid = demoNodes.find((n) => n.id === "vid")!;
    const label = nodeAriaLabel(vid);
    expect(label.startsWith(`${(vid.data as { name: string }).name}, video`)).toBe(true);
    expect(label).toMatch(/, 2 pins/);
    expect(label).not.toMatch(/liked|reason|why/);
    expect(nodeAriaLabel(memo("a\n b", "shape"))).toBe("Shape: a b");
  });
});

describe("keepRows", () => {
  const row = (id: string, label = id): LayerRow => ({ id, kind: "memo", icon: "memo", label, depth: 1 });
  it("gives the old list back when nothing in it changed", () => {
    const was = [row("a"), row("b")];
    expect(keepRows(was, [row("a"), row("b")])).toBe(was);
  });
  it("keeps every row but the one that changed, wherever it stands now", () => {
    const was = [row("a"), row("b"), row("c")];
    const now = keepRows(was, [row("c"), row("a"), row("b", "new words")]);
    expect(now.map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect([now[0] === was[2], now[1] === was[0], now[2] === was[1]]).toEqual([true, true, false]);
  });
  it("sees a removed and an added row", () => {
    const was = [row("a"), row("b")];
    expect(keepRows(was, [row("a")])).toEqual([row("a")]);
    expect(keepRows(was, [row("a"), row("b"), row("c")])).toHaveLength(3);
  });
});
