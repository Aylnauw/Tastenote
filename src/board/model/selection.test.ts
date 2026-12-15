import { describe, expect, it } from "vitest";
import { demoNodes } from "../demo";
import { nodeRect } from "./rects";
import type { Edge } from "@xyflow/react";
import type { BoardNode } from "../types";
import { deselect, pruneEdgeSelection, selectionBounds, selectOnly } from "./selection";

describe("selectionBounds", () => {
  it("is the union of the selected rects", () => {
    const a = nodeRect(demoNodes, "memo");
    const b = nodeRect(demoNodes, "psd");
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    expect(selectionBounds(demoNodes, ["memo", "psd"])).toEqual({
      x,
      y,
      w: Math.max(a.x + a.w, b.x + b.w) - x,
      h: Math.max(a.y + a.h, b.y + b.h) - y,
    });
  });
  it("unions rects that differ on both axes (literal numbers)", () => {
    const nodes: BoardNode[] = [
      { id: "a", type: "memo", position: { x: 10, y: 50 }, width: 100, height: 40, data: { text: "", author: "" } },
      { id: "b", type: "memo", position: { x: 60, y: 20 }, width: 200, height: 60, data: { text: "", author: "" } },
    ];
    expect(selectionBounds(nodes, ["a", "b"])).toEqual({ x: 10, y: 20, w: 250, h: 70 });
  });
  it("uses absolute coordinates for a frame child", () => {
    expect(selectionBounds(demoNodes, ["img"])).toEqual(nodeRect(demoNodes, "img"));
    expect(nodeRect(demoNodes, "img").x).toBe(88);
  });
  it("is null for nothing", () => {
    expect(selectionBounds(demoNodes, [])).toBeNull();
  });
});

describe("pruneEdgeSelection", () => {
  const sel = (ids: string[]) => demoNodes.map((n) => ({ ...n, selected: ids.includes(n.id) }));
  const edge = (selected: boolean): Edge[] => [{ id: "vid-memo", source: "vid", target: "memo", selected }];
  it("deselects an edge with one selected end", () => {
    expect(pruneEdgeSelection(sel(["vid"]), edge(true))[0].selected).toBe(false);
  });
  it("keeps an edge with both ends selected", () => {
    const edges = edge(true);
    expect(pruneEdgeSelection(sel(["vid", "memo"]), edges)).toBe(edges);
  });
  it("keeps an edge selected alone", () => {
    const edges = edge(true);
    expect(pruneEdgeSelection(sel([]), edges)).toBe(edges);
  });
});

describe("selectOnly", () => {
  it("selects one item and clears the rest", () => {
    const out = selectOnly([{ id: "a", selected: true }, { id: "b" }], "b");
    expect(out.map((x) => x.selected)).toEqual([false, true]);
  });
  it("clears all for null", () => {
    expect(selectOnly([{ id: "a", selected: true }, { id: "b" }], null).map((x) => x.selected)).toEqual([false, false]);
  });
  it("keeps the objects whose selection does not change", () => {
    const items = [{ id: "a", selected: true }, { id: "b", selected: false }, { id: "c", selected: true }];
    const out = selectOnly(items, "a");
    expect([out[0] === items[0], out[1] === items[1], out[2].selected]).toEqual([true, true, false]);
  });
});

describe("deselect", () => {
  it("clears the selection and keeps every other object", () => {
    const items: { id: string; selected?: boolean }[] = [{ id: "a", selected: true }, { id: "b" }];
    const out = deselect(items);
    expect(out[0].selected).toBe(false);
    expect(out[1]).toBe(items[1]);
  });
});
