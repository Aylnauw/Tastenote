import { describe, expect, it } from "vitest";
import { cardKey, type LookView, lookStore, onSelected } from "./state";

const view = (file: string, over: Partial<LookView> = {}): LookView => ({ source: { board: "B", file, name: file }, color: null, scope: "all", ...over });

describe("selecting a card while the panel is open", () => {
  it("keeps the panel for the card it looks from, for nothing, and for a card without a picture", () => {
    expect(onSelected(view("a.png"), null, { board: "B", file: "a.png" })).toBe("keep");
    expect(onSelected(view("a.png"), null, null)).toBe("keep");
    expect(onSelected(null, null, { board: "B", file: "b.png" })).toBe("keep");
  });
  it("turns it to look from another card, and drops the color asked for", () => {
    expect(onSelected(view("a.png", { color: { name: "red" } }), null, { board: "B", file: "clip.mp4" })).toBe("turn");
  });
  it("leaves it alone for the card a press in the panel led to", () => {
    expect(onSelected(view("a.png"), cardKey({ board: "C", file: "x.png" }), { board: "C", file: "x.png" })).toBe("led");
  });
  it("a store that opens from a new card starts with no color", () => {
    lookStore.open({ board: "B", file: "a.png", name: "a" });
    lookStore.change({ color: { name: "red" } });
    lookStore.open({ board: "B", file: "clip.mp4", name: "clip" });
    expect(lookStore.get().view).toMatchObject({ color: null, source: { file: "clip.mp4" } });
    lookStore.close();
  });
});
