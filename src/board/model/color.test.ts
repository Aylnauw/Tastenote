import { describe, expect, it } from "vitest";
import { addToPalette, inkLook, isHex, mainColors, paletteColors, removeFromPalette, textOn, toHex } from "./color";
import { readStyle, setStyle } from "./edit";
import { readArrowStyle } from "./arrowStyle";
import type { BoardNode } from "../types";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("custom colors", () => {
  it("reads what was typed as #RRGGBB", () => {
    expect(toHex("#abc")).toBe("#AABBCC");
    expect(toHex("ff8800")).toBe("#FF8800");
    expect(toHex(" #12aBcD ")).toBe("#12ABCD");
    expect(toHex("#12345")).toBeNull();
    expect(toHex("red")).toBeNull();
  });
  it("stores only the upper-case form", () => {
    expect(isHex("#FF8800")).toBe(true);
    expect(isHex("#ff8800")).toBe(false);
    expect(isHex("orange")).toBe(false);
  });
  it("puts dark words on light colors and light words on dark ones", () => {
    expect(textOn("#FFFFFF")).toBe("dark");
    expect(textOn("#F4E27A")).toBe("dark");
    expect(textOn("#000000")).toBe("light");
    expect(textOn("#1E3A8A")).toBe("light");
  });
  it("gives a named ink its class and a hex its --ink", () => {
    expect(inkLook("red")).toEqual({ className: "ink-red" });
    expect(inkLook("#112233")).toEqual({ className: "ink-custom", style: { "--ink": "#112233" } });
    expect(inkLook(undefined)).toEqual({});
  });
  it("keeps a palette of sixteen, newest first, without repeats", () => {
    const s = store();
    for (let i = 0; i < 20; i++) addToPalette(`#0000${String(i).padStart(2, "0")}` as `#${string}`, s);
    addToPalette("#000003", s);
    const p = paletteColors(s);
    expect(p).toHaveLength(16);
    expect(p[0]).toBe("#000003");
    expect(new Set(p).size).toBe(16);
    expect(removeFromPalette("#000003", s)).not.toContain("#000003");
  });
  it("adds many at once, the first one first", () => {
    const s = store();
    addToPalette("#111111", s);
    expect(addToPalette(["#AAAAAA", "#BBBBBB"], s)).toEqual(["#AAAAAA", "#BBBBBB", "#111111"]);
  });
  it("survives bad storage", () => {
    expect(paletteColors({ getItem: () => "{oops" })).toEqual([]);
  });
  it("finds a picture's main colors, the most-used first, near ones once", () => {
    const px: number[] = [];
    const put = (n: number, r: number, g: number, b: number, a = 255) => { for (let i = 0; i < n; i++) px.push(r, g, b, a); };
    put(50, 250, 10, 10);
    put(48, 235, 12, 8); // near the red, in the next box: taken once
    put(30, 10, 10, 250);
    put(10, 0, 0, 0, 0); // see-through: left out
    const c = mainColors(px, 6);
    expect(c[0]).toBe("#FA0A0A");
    expect(c).toHaveLength(2);
    expect(c[1]).toBe("#0A0AFA");
  });
});

describe("hex colors in board data", () => {
  it("are kept by readStyle and readArrowStyle, odd values are not", () => {
    expect(readStyle({ ink: "#AA00FF" }, ["ink"])).toEqual({ ink: "#AA00FF" });
    expect(readStyle({ ink: "#aa00ff" }, ["ink"])).toEqual({});
    expect(readStyle({ ink: "url(x)" }, ["ink"])).toEqual({});
    expect(readArrowStyle({ color: "#AA00FF" })).toEqual({ color: "#AA00FF" });
    expect(readArrowStyle({ color: "#AA00F" })).toEqual({});
  });
  it("a note takes a hex color and gives it back to blue", () => {
    const memo = { id: "m", type: "memo", position: { x: 0, y: 0 }, data: { text: "", author: "A" } } as BoardNode;
    const [a] = setStyle([memo], "m", { color: "#123456" });
    expect(a.data).toMatchObject({ color: "#123456" });
    const [b] = setStyle([a], "m", { color: "blue" });
    expect("color" in b.data).toBe(false);
  });
});

describe("shape and text styles (1.1.5)", () => {
  const shape = { id: "s", type: "memo", position: { x: 0, y: 0 }, data: { text: "", author: "A", look: "shape" } } as BoardNode;
  it("keeps form, fill and text marks; drops defaults and junk", () => {
    expect(readStyle({ form: "star", fill: "tint", bold: true, italic: "yes", align: "right", font: "mono", size: "xlarge" }, ["form", "fill", "bold", "italic", "align", "font", "size"]))
      .toEqual({ form: "star", fill: "tint", bold: true, align: "right", font: "mono", size: "xlarge" });
    expect(readStyle({ form: "rect", fill: "none", font: "sans", form2: "x" }, ["form", "fill", "font"])).toEqual({});
    expect(readStyle({ form: "blob" }, ["form"])).toEqual({});
  });
  it("turns a mark off by removing it", () => {
    const [on] = setStyle([shape], "s", { bold: true, form: "diamond" });
    expect(on.data).toMatchObject({ bold: true, form: "diamond" });
    const [off] = setStyle([on], "s", { bold: false, form: "rect" });
    expect("bold" in off.data || "form" in off.data).toBe(false);
  });
});
