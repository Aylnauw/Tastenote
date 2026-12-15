import { describe, expect, it } from "vitest";
import { boardMarkdown } from "./share";
import { search } from "./search";
import type { BoardNode } from "./types";

const media = (id: string, name: string, extra: object = {}, parentId?: string): BoardNode =>
  ({ id, type: "media", position: { x: 0, y: 0 }, parentId, data: { kind: "Image", name, file: name, src: "", tw: 100, ar: 1, verdict: null, ...extra } }) as BoardNode;
const nodes: BoardNode[] = [
  { id: "f1", type: "frame", position: { x: 0, y: 0 }, data: { title: "Openers" } },
  media("m1", "Reel.jpg", { verdict: "like", reason: "Title lands\\nfast" }, "f1"),
  media("m2", "Tower.png", { verdict: "dislike" }),
  { id: "n1", type: "memo", position: { x: 0, y: 0 }, data: { text: "Cut two frames", author: "A" } },
  { id: "n2", type: "memo", position: { x: 0, y: 0 }, data: { text: "🔥", author: "A", look: "emoji" } },
];

describe("boardMarkdown", () => {
  it("lists references with frame, earlier reason and pins, then notes", () => {
    expect(boardMarkdown("Dec", nodes)).toBe(
      "# Dec\n\n## References\n\n- Reel.jpg · in Openers\n  Title lands\\nfast\n- Tower.png\n\n## Notes\n\n- Cut two frames\n",
    );
  });
});

describe("search", () => {
  const boards = [{ id: "Dec", name: "Dec", thumb: null }, { id: "Logos", name: "Logos", thumb: null }];
  it("finds cards by name or reason, title matches first", () => {
    expect(search("title", nodes, boards, "Dec").map((h) => h.id)).toEqual(["m1"]);
    expect(search("t", nodes, boards, "Dec").map((h) => h.id)[0]).toBe("m2");
  });
  it("needs every word", () => {
    expect(search("reel fast", nodes, boards, "Dec").map((h) => h.id)).toEqual(["m1"]);
    expect(search("reel tower", nodes, boards, "Dec")).toEqual([]);
  });
  it("lists other boards, never the open one", () => {
    expect(search("", nodes, boards, "Dec").map((h) => h.id)).toEqual(["Logos"]);
    expect(search("log", nodes, boards, "Dec").map((h) => h.kind)).toEqual(["board"]);
  });
});

describe("boardMarkdown, comments and links", () => {
  it("lists a card's comments under it and a memo's connected card", () => {
    const nodes = [
      { id: "a", type: "media", position: { x: 0, y: 0 }, data: { name: "APC.jpg", file: "a.jpg", verdict: "like" } },
      { id: "c", type: "comment", parentId: "a", position: { x: 0, y: 0 }, data: { author: "Aylyn", text: "Crop tighter", replies: [{ id: "r", author: "Claude", text: "To\nthe eyes?", at: "2026-12-13T10:00:00.000Z" }] } },
      { id: "m", type: "memo", position: { x: 0, y: 0 }, data: { text: "Use for the opener", author: "Aylyn" } },
    ] as unknown as BoardNode[];
    const md = boardMarkdown("Dec", nodes, [{ id: "e", source: "m", target: "a" }]);
    expect(md).toContain("- APC.jpg\n  - Aylyn: Crop tighter\n    - Claude: To the eyes?");
    expect(md).toContain("- Use for the opener · → APC.jpg");
    expect(md).not.toMatch(/^- Aylyn: Crop tighter/m);
  });
});

describe("pins in search and share", () => {
  const card = {
    id: "p1", type: "media", position: { x: 0, y: 0 },
    data: { kind: "Video", name: "opener.mp4", file: "opener.mp4", src: "", tw: 100, ar: 1, verdict: null, pins: [
      { id: "a", kind: "steal", text: "the overshoot\non the type" },
      { id: "b", kind: "skip", text: "카메라 흔들림", x: 0.5, y: 0.5, t: 2.433 },
    ] },
  } as BoardNode;

  it("finds a card by the words of its pins", () => {
    expect(search("overshoot", [card], [], "x").map((h) => h.id)).toEqual(["p1"]);
    expect(search("흔들림", [card], [], "x").map((h) => h.id)).toEqual(["p1"]);
  });

  it("lists the pins under their card, a video pin with its time", () => {
    expect(boardMarkdown("B", [card])).toContain("- opener.mp4\n  - Steal: the overshoot on the type\n  - Skip: 카메라 흔들림 (0:02.4)\n");
  });
});
