import { describe, expect, it } from "vitest";
import { hits } from "./find";

describe("hits", () => {
  it("finds words whatever their case", () => expect(hits("Frame, frames", "frame")).toEqual([{ from: 0, to: 5 }, { from: 7, to: 12 }]));
  it("finds Korean stored either way", () => {
    expect(hits("색을 고른다", "색")).toEqual([{ from: 0, to: 1 }]);
    expect(hits("색".normalize("NFD"), "색")).toHaveLength(1);
  });
  it("reads signs as signs", () => {
    expect(hits("a.b (c) a+b", "(c)")).toEqual([{ from: 4, to: 7 }]);
    expect(hits("abc", ".")).toEqual([]);
    expect(hits("a b", " ")).toEqual([]);
  });
});
