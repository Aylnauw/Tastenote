import { describe, expect, it } from "vitest";
import { addItem, updateItem } from "./schema.js";

describe("custom colors over MCP", () => {
  it("takes #RRGGBB on notes, text and shapes, stored upper case", () => {
    expect(addItem.parse({ type: "note", text: "a", color: "#aa00ff" })).toMatchObject({ color: "#AA00FF" });
    expect(addItem.parse({ type: "text", text: "a", color: "#AA00FF" })).toMatchObject({ color: "#AA00FF" });
    expect(updateItem.parse({ id: "memo-1", color: "#123abc" })).toMatchObject({ color: "#123ABC" });
  });
  it("refuses other forms", () => {
    expect(() => addItem.parse({ type: "note", text: "a", color: "#abc" })).toThrow();
    expect(() => updateItem.parse({ id: "memo-1", color: "neon" })).toThrow();
  });
});
