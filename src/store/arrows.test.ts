import { describe, expect, it } from "vitest";
import { putArrows, withArrow, withoutArrow } from "./arrows";

const media = (id: string, file: string, x: number, y: number, more = {}) => ({ id, type: "media", file, position: { x, y }, tw: 100, ar: 1, ...more });
const board = (edges: unknown[] = []) =>
  `${JSON.stringify({ version: 1, keep: "me", nodes: [{ id: "f", type: "frame", position: { x: 1000, y: 0 }, width: 400, height: 400 }, media("a", "a.png", 0, 0), media("b", "나.png", 20, 20, { parentId: "f" }), media("c", "c.png", 0, 600)], edges }, null, 2)}\n`;
const edges = (text: string | null) => (JSON.parse(text!) as { edges: Record<string, unknown>[] }).edges;

describe("arrows", () => {
  it("joins the sides that face each other, also for a card in a frame", () => {
    expect(edges(withArrow(board(), "a.png", "나.png"))).toEqual([{ id: "e-a-r-b-l", source: "a", target: "b", sourceHandle: "r", targetHandle: "l" }]);
    expect(edges(withArrow(board(), "c.png", "a.png"))[0]).toMatchObject({ sourceHandle: "t", targetHandle: "b" });
  });
  it("finds a file by its name however it is composed", () => {
    expect(edges(withArrow(board(), "a.png", "나.png".normalize("NFD")))).toHaveLength(1);
  });
  it("draws one arrow only, and leaves the rest of the file", () => {
    const once = withArrow(board(), "a.png", "c.png")!;
    expect(withArrow(once, "c.png", "a.png")).toBe(once);
    expect(JSON.parse(once)).toMatchObject({ keep: "me" });
    expect(withoutArrow(once, "c.png", "a.png")!.text).toBe(board());
  });
  it("gives up on a card that is gone or a broken file", () => {
    expect(withArrow(board(), "a.png", "gone.png")).toBeNull();
    expect(withArrow("{", "a.png", "c.png")).toBeNull();
  });
  it("puts removed arrows back as they were, words and all", () => {
    const had = board([{ id: "old", source: "c", target: "a", label: "then" }, { id: "x", source: "a", target: "b" }]);
    const { text, cut } = withoutArrow(had, "a.png", "c.png")!;
    expect(edges(text).map((e) => e.id)).toEqual(["x"]);
    expect(edges(putArrows(text, cut)).map((e) => [e.id, e.label])).toEqual([["x", undefined], ["old", "then"]]);
  });
});
