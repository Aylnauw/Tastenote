import { describe, expect, it } from "vitest";
import { BOARD_COLORS, CANVAS, colorIn, isLight, saveColor, withColor } from "./boardColor";
import { mergeBoard, parseBoard } from "../store/merge";

const text = JSON.stringify({ version: 1, nodes: [{ id: "a", odd: 1 }], edges: [], theirs: { x: 1 } });

describe("a board's color", () => {
  it("is read from board.json, and is the app's own when there is none or it is no color", () => {
    expect(colorIn(null)).toBe(CANVAS);
    expect(colorIn(text)).toBe(CANVAS);
    expect(colorIn(text.replace("{", '{"color":"red;",'))).toBe(CANVAS);
    expect(colorIn(withColor(text, "#17202E"))).toBe("#17202E");
  });
  it("leaves the rest of the file as it was, and goes away for the app's own", () => {
    const on = withColor(text, "#F2EFE8")!;
    expect(JSON.parse(on)).toEqual({ ...JSON.parse(text), color: "#F2EFE8" });
    expect(JSON.parse(withColor(on, CANVAS)!)).toEqual(JSON.parse(text));
    expect(withColor("{broken", "#F2EFE8")).toBeNull();
  });
  it("outlives a save of the cards", () => {
    const base = parseBoard(text)!;
    const ours = { ...base, nodes: [...base.nodes, { id: "b", type: "memo", position: { x: 0, y: 0 } }] };
    expect(mergeBoard(base, ours, parseBoard(withColor(text, "#F2EFE8")!)!).board).toMatchObject({ color: "#F2EFE8", nodes: [{ id: "a" }, { id: "b" }] });
  });
  it("is written over what someone wrote in between, without losing it", async () => {
    let disk = text;
    let first = true;
    const fs = {
      readText: async () => disk,
      swapText: async (_: string, expected: string | null, next: string) => {
        if (first) { first = false; disk = disk.replace('"id":"a"', '"id":"z"'); }
        if (disk !== expected) return { ok: false, current: disk };
        disk = next;
        return { ok: true, current: disk };
      },
    };
    expect(await saveColor(fs, "B", "#DCE7F2")).toBe(true);
    expect(JSON.parse(disk)).toMatchObject({ color: "#DCE7F2", nodes: [{ id: "z" }] });
  });
  it("knows which need dark words", () => {
    expect(BOARD_COLORS.filter((c) => isLight(c.color)).map((c) => c.name)).toEqual(["Paper", "Sky", "Sage", "Blush"]);
  });
});
