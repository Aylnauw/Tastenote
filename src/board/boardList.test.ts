import { describe, expect, it } from "vitest";
import { boardRowState, createErrorText, trashBody } from "./boardList";

describe("boardRowState", () => {
  it("is open only for the open board", () => {
    expect(boardRowState("Kinetic type", "Kinetic type")).toBe("open");
    expect(boardRowState("Demo", "Kinetic type")).toBe("closed");
  });
});

describe("createErrorText", () => {
  it("maps both errors to their copy", () => {
    expect(createErrorText("exists")).toBe("A board with that name already exists.");
    expect(createErrorText("empty")).toBe("Name the board.");
  });
});

describe("trashBody (round 14)", () => {
  const none = { cards: 0, notes: 0, comments: 0, frames: 0, drawings: 0, pages: 0, files: 0 };
  it("says what is on the canvas, not only the cards", () => {
    expect(trashBody({ ...none, cards: 3, notes: 2, comments: 1, frames: 1, files: 12 })).toBe(
      "3 cards, 2 notes, 1 comment and 1 frame on the canvas; 12 files in the folder go with it. ⌘Z undoes it, or take it out of the Trash in Finder.",
    );
  });
  it("a board of notes and comments does not say 0 cards", () => {
    expect(trashBody({ ...none, notes: 1, comments: 2, files: 0 })).toMatch(/^1 note and 2 comments on the canvas; 0 files in the folder go with it\./);
  });
  it("an empty canvas says so", () => {
    expect(trashBody({ ...none, files: 1 })).toMatch(/^An empty canvas; 1 file in the folder go with it\./);
  });
});
