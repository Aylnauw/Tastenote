import { describe, expect, it } from "vitest";
import type { BoardNode } from "../types";
import { alignSelected, spreadSelected } from "./arrange";
import { removeSelection } from "./edit";

const note = (id: string, x: number, y: number, more: Partial<BoardNode> = {}) =>
  ({ id, type: "memo", position: { x, y }, width: 100, height: 100, selected: true, data: { text: id, author: "" }, ...more }) as BoardNode;
const at = (ns: BoardNode[]) => Object.fromEntries(ns.map((n) => [n.id, [n.position.x, n.position.y]]));

describe("align", () => {
  const ns = [note("a", 0, 0), note("b", 200, 50, { width: 50 }), note("c", 90, 300)];
  it("lines up on the left, right and middle of the whole", () => {
    expect(at(alignSelected(ns, "left"))).toEqual({ a: [0, 0], b: [0, 50], c: [0, 300] });
    expect(at(alignSelected(ns, "right"))).toEqual({ a: [150, 0], b: [200, 50], c: [150, 300] });
    expect(at(alignSelected(ns, "center"))).toEqual({ a: [75, 0], b: [100, 50], c: [75, 300] });
  });
  it("lines up on the top, bottom and middle", () => {
    expect(at(alignSelected(ns, "top"))).toEqual({ a: [0, 0], b: [200, 0], c: [90, 0] });
    expect(at(alignSelected(ns, "bottom"))).toEqual({ a: [0, 300], b: [200, 300], c: [90, 300] });
    expect(at(alignSelected(ns, "middle"))).toEqual({ a: [0, 150], b: [200, 150], c: [90, 150] });
  });
  it("leaves locked items and returns the same list when nothing moves", () => {
    const locked = [note("a", 0, 0), note("b", 40, 0, { draggable: false }), note("c", 80, 0)];
    expect(at(alignSelected(locked, "left"))).toEqual({ a: [0, 0], b: [40, 0], c: [0, 0] });
    const level = [note("a", 0, 0), note("b", 300, 0)];
    expect(alignSelected(level, "top")).toBe(level);
  });
});

describe("spread", () => {
  it("gives equal room across, the first and last staying", () => {
    const ns = [note("a", 0, 0), note("b", 120, 0), note("c", 500, 0, { width: 40 })];
    // Room: (540 - 0 - 240) / 2 = 150.
    expect(at(spreadSelected(ns, "x"))).toEqual({ a: [0, 0], b: [250, 0], c: [500, 0] });
  });
  it("gives equal room down, and needs three", () => {
    const ns = [note("a", 0, 0), note("b", 0, 110), note("c", 0, 400)];
    expect(at(spreadSelected(ns, "y"))).toEqual({ a: [0, 0], b: [0, 200], c: [0, 400] });
    const two = ns.slice(0, 2);
    expect(spreadSelected(two, "y")).toBe(two);
  });
});

describe("lock and delete", () => {
  it("keeps a locked item, also inside a frame that goes, where it is seen", () => {
    const frame = note("f", 100, 100, { type: "frame", data: { title: "" } } as Partial<BoardNode>);
    const ns = [frame, note("kid", 10, 20, { parentId: "f", selected: false, draggable: false }), note("other", 5, 5, { parentId: "f", selected: false }), note("pinned", 0, 0, { draggable: false })];
    const out = removeSelection(ns, []).nodes;
    expect(out.map((n) => n.id)).toEqual(["kid", "pinned"]);
    expect(out[0].position).toEqual({ x: 110, y: 120 });
    expect(out[0].parentId).toBeUndefined();
  });
});

import { geometryOf, setGeometry, setLocked } from "./arrange";

describe("typed place and size", () => {
  const frame = note("f", 100, 100, { type: "frame", width: 400, height: 400, data: { title: "" } } as Partial<BoardNode>);
  const card = { id: "c", type: "media", position: { x: 10, y: 10 }, parentId: "f", data: { kind: "Image", name: "a", file: "a.png", src: "", tw: 200, ar: 0.5, verdict: null, fit: true } } as unknown as BoardNode;
  it("shows a place on the board and moves the item by it, also inside a frame", () => {
    const ns = [frame, card];
    expect(geometryOf(ns, "c")!.rect).toMatchObject({ x: 110, y: 110, w: 200, h: 100 });
    const out = setGeometry(ns, "c", { x: 150 });
    expect(out[1].position).toEqual({ x: 50, y: 10 });
  });
  it("keeps a card's shape: H sets its width", () => {
    const out = setGeometry([frame, card], "c", { h: 50 });
    expect(out[1].data).toMatchObject({ tw: 100 });
    expect("fit" in out[1].data).toBe(false);
  });
  it("sizes a note freely and leaves a locked item", () => {
    const n = note("n", 0, 0);
    expect(setGeometry([n], "n", { w: 300 })[0]).toMatchObject({ width: 300, height: 100 });
    const [locked] = setLocked([n], new Set(["n"]), true);
    expect(locked).toMatchObject({ draggable: false, deletable: false });
    expect(setGeometry([locked], "n", { x: 40 })[0].position.x).toBe(0);
    const [free] = setLocked([locked], new Set(["n"]), false);
    expect("draggable" in free || "deletable" in free).toBe(false);
  });
});
