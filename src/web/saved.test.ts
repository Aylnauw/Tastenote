import { describe, expect, it } from "vitest";
import { savedFor } from "../store/savedFiles";

describe("saved files", () => {
  const names = ["a.example-x.pdf", "a.example-x (2).pdf", "a.example-x (10).pdf", "a.example-x.md", "a.example-x-2.pdf", "a.example-x.png", "other.md"];
  it("finds the newest of a card's own", () => {
    expect(savedFor(names, "a.example-x.md")).toEqual({ pdf: "a.example-x (10).pdf", md: "a.example-x.md" });
    expect(savedFor(names, "a.example-x-2.md")).toEqual({ pdf: "a.example-x-2.pdf" });
    expect(savedFor(names, "a.example.md")).toBeUndefined();
  });
  it("matches a name however the folder spells its Hangul", () => {
    expect(savedFor(["한글.pdf".normalize("NFD")], "한글.md")?.pdf).toBeDefined();
  });
});
