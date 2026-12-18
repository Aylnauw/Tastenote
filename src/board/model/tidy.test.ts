import { describe, expect, it } from "vitest";
import type { BoardNode } from "../types";
import { tidyIds, tidyUp } from "./tidy";

const note = (id: string, x: number, y: number, more: Partial<BoardNode> = {}) =>
  ({ id, type: "memo", position: { x, y }, width: 100, height: 100, selected: true, data: { text: id, author: "" }, ...more }) as BoardNode;
const at = (ns: BoardNode[]) => Object.fromEntries(ns.map((n) => [n.id, [n.position.x, n.position.y]]));

describe("tidyUp", () => {
  it("sets a loose pile in level rows with equal room, in reading order, the corner kept", () => {
    const ns = [note("b", 130, 12), note("a", 10, 20), note("d", 155, 190), note("c", 12, 170)];
    expect(at(tidyUp(ns))).toEqual({ a: [10, 12], b: [142, 12], c: [10, 160], d: [142, 160] });
  });
  it("changes nothing the second time", () => {
    const once = tidyUp([note("b", 130, 12), note("a", 10, 20), note("c", 12, 170)]);
    expect(tidyUp(once).every((n, i) => n === once[i])).toBe(true);
  });
  it("leaves what is not selected, a comment and the cards of a selected frame where they are", () => {
    const frame = note("f", 0, 0, { type: "frame", width: 300, height: 200, data: { title: "" } } as Partial<BoardNode>);
    const ns = [frame, note("kid", 20, 20, { parentId: "f" }), note("a", 330, 30), note("still", 900, 5, { selected: false }), note("say", 500, 7, { type: "comment" } as Partial<BoardNode>)];
    const out = at(tidyUp(ns));
    expect(tidyIds(ns)).toEqual(["f", "a"]);
    expect([out.f, out.kid, out.a, out.still, out.say]).toEqual([[0, 0], [20, 20], [332, 0], [900, 5], [500, 7]]);
  });
  it("is not offered for one item or for items of different frames", () => {
    expect(tidyIds([note("a", 0, 0)])).toEqual([]);
    expect(tidyIds([note("a", 0, 0, { parentId: "f" }), note("b", 0, 0)])).toEqual([]);
  });
});
