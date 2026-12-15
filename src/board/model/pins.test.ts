import { describe, expect, it } from "vitest";
import type { BoardNode, MediaData } from "../types";
import { addPin, coverRect, editPin, pinTimeText, removePin } from "./pins";

const card = (id: string, file: string, extra: Partial<MediaData> = {}): BoardNode =>
  ({ id, type: "media", position: { x: 0, y: 0 }, data: { kind: "Image", name: file, file, src: "", tw: 100, ar: 1, verdict: null, ...extra } }) as BoardNode;
const pins = (ns: BoardNode[], id: string) => (ns.find((n) => n.id === id)!.data as MediaData).pins;

describe("pin edits", () => {
  const base = [card("a", "one.png"), card("b", "one.png"), card("c", "two.png")];

  it("adds a pin to every card of the file, with its words trimmed", () => {
    const { nodes, id } = addPin(base, "a", { kind: "steal", text: "  this \n", x: 0.5, y: 0.25 });
    expect(pins(nodes, "a")).toEqual([{ id, kind: "steal", text: "this", x: 0.5, y: 0.25 }]);
    expect(pins(nodes, "b")).toEqual(pins(nodes, "a"));
    expect(pins(nodes, "c")).toBeUndefined();
  });

  it("makes no pin without words, or on a card still being copied", () => {
    expect(addPin(base, "a", { kind: "skip", text: "  " })).toEqual({ nodes: base, id: null });
    const copying = [card("x", "x.png", { copying: "t" })];
    expect(addPin(copying, "x", { kind: "skip", text: "no" }).nodes).toBe(copying);
  });

  it("edits, keeps the old words when emptied, and keeps the spot inside the picture", () => {
    const { nodes, id } = addPin(base, "a", { kind: "steal", text: "one", x: 0.5, y: 0.5 });
    const out = editPin(nodes, "a", id!, { kind: "skip", text: "  ", x: 1.4, y: -0.2 });
    expect(pins(out, "b")).toEqual([{ id, kind: "skip", text: "one", x: 1, y: 0 }]);
    expect(editPin(out, "a", id!, { kind: "skip" })).toBe(out);
    expect(editPin(out, "a", "nope", { text: "y" })).toBe(out);
  });

  it("removes a pin, and the list with its last one", () => {
    const { nodes, id } = addPin(base, "a", { kind: "steal", text: "one" });
    const out = removePin(nodes, "b", id!);
    expect(pins(out, "a")).toBeUndefined();
    expect("pins" in out[0].data).toBe(false);
    expect(removePin(out, "a", id!)).toBe(out);
  });

  it("writes a time as minutes, seconds and tenths", () => {
    expect(pinTimeText(0.433)).toBe("0:00.4");
    expect(pinTimeText(2.4)).toBe("0:02.4");
    expect(pinTimeText(83.96)).toBe("1:23.9");
  });
});

describe("where a picture sits in its box", () => {
  it("fills it when the shapes match, and is cut evenly when they differ", () => {
    expect(coverRect({ w: 200, h: 100 }, { w: 400, h: 200 })).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    expect(coverRect({ w: 200, h: 100 }, { w: 100, h: 100 })).toEqual({ x: 0, y: -50, w: 200, h: 200 });
    expect(coverRect({ w: 100, h: 100 }, { w: 200, h: 100 })).toEqual({ x: -50, y: 0, w: 200, h: 100 });
    expect(coverRect({ w: 120, h: 80 }, null)).toEqual({ x: 0, y: 0, w: 120, h: 80 });
  });
});
