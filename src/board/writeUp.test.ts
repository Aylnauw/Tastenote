import { describe, expect, it } from "vitest";
import { refText } from "../store/refLinks";
import { inReadingOrder, piecesOf } from "./toPage";
import type { BoardNode } from "./types";
import { writeUp } from "./writeUp";

const n = (id: string, type: string, x: number, y: number, data: object, parentId?: string) => ({ id, type, position: { x, y }, data, ...(parentId ? { parentId } : {}) }) as unknown as BoardNode;
const card = (id: string, x: number, y: number, parent?: string, more: object = {}) => n(id, "media", x, y, { kind: "Image", name: `${id}.png`, file: `${id}.png`, ...more }, parent);

describe("writeUp", () => {
  it("has a heading for each frame, its cards, what their pins say and its notes, in reading order", () => {
    const nodes = [
      n("f2", "frame", 500, 0, { title: "Second" }),
      n("f1", "frame", 0, 10, { title: " First\nline " }),
      card("b", 200, 10, "f1"),
      card("a", 0, 20, "f1"),
      card("p", 0, 300, "f1", { reason: "slow", pins: [{ kind: "steal", text: "the\npause", t: 3 }, { kind: "skip", text: "glow" }] }),
      n("m", "memo", 0, 500, { text: "one\n\n# two" }, "f1"),
      n("e", "memo", 0, 600, { text: "🔥", look: "emoji" }, "f1"),
      n("in", "frame", 0, 700, { title: "" }, "f1"),
      card("deep", 0, 0, "in"),
      n("pg", "page", 0, 0, { page: "wiki/x/Notes.md" }, "f2"),
      card("loose", 0, 2000),
    ];
    expect(writeUp("B", nodes)).toBe([
      refText("B", "loose.png"),
      "## First line",
      `${refText("B", "a.png")} ${refText("B", "b.png")}`,
      `${refText("B", "p.png")}\n\n- slow\n- Steal: the pause (0:03.0)\n- Skip: glow`,
      "- one # two",
      "### Untitled frame",
      refText("B", "deep.png"),
      "## Second",
      "- [[Notes]]",
    ].join("\n\n"));
    expect(writeUp("B", nodes, "f2")).toBe("- [[Notes]]");
    expect(writeUp("B", [])).toBe("");
  });
  it("sets pictures three to a row", () => expect(writeUp("B", [0, 1, 2, 3].map((i) => card(`c${i}`, i * 10, 0))).split("\n\n").map((l) => l.split("![").length - 1)).toEqual([3, 1]));
});

describe("what goes on a page", () => {
  it("is in reading order, without emoji and cards still being copied", () => {
    expect(inReadingOrder([card("c", 0, 200), card("b", 300, 0), card("a", 0, 60)]).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(piecesOf("B", [card("a", 0, 0), card("x", 0, 0, undefined, { copying: "t" }), n("m", "memo", 0, 90, { text: "hi\nyou" }), n("e", "memo", 0, 90, { text: "🔥", look: "emoji" })])).toEqual([refText("B", "a.png"), "- hi you"]);
  });
});
