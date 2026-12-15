import { describe, expect, it } from "vitest";
import { isNamed, search, searchAway, searchIdeas } from "./search";
import type { BoardNode, MediaData } from "./types";
import type { Idea } from "../store/ideas";

const video = (id: string, name: string, note = "") => ({ id, type: "media", position: { x: 0, y: 0 }, data: { kind: "Video", name, file: name, note, src: "" } }) as unknown as BoardNode;
const nodes = [video("v1", "studio.mp4"), video("v2", "press.mp4", "grain")];
const said = new Map([
  ["v1", [{ s: 0, e: 3, text: "Hello there." }, { s: 13.4, e: 16, text: "We keep the grain and skip the shake." }, { s: 16, e: 18, text: "파란색은 두 번 나눠 찍어요." }]],
]);
const run = (q: string) => search(q, nodes, [], "b", 30, said).map((h) => (h.kind === "card" ? [h.id, h.detail, h.at] : [h.id]));

describe("search over what is said", () => {
  it("finds a card by a line, with its time", () => {
    expect(run("skip shake")).toEqual([["v1", "0:13 We keep the grain and skip the shake.", 13.4]]);
    expect(run("파란색")).toEqual([["v1", "0:16 파란색은 두 번 나눠 찍어요.", 16]]);
  });
  it("ranks a card's own words above what is said in it", () => {
    expect(run("grain").map((h) => h[0])).toEqual(["v2", "v1"]);
    expect(run("grain")[0][2]).toBeUndefined();
  });
  it("finds words spread over two lines at the first of them", () => {
    expect(run("hello shake")).toEqual([["v1", "0:00 Hello there.", 0]]);
  });
  it("finds nothing that is not said", () => {
    expect(run("camera")).toEqual([]);
  });
});

describe("search beyond the open board", () => {
  const card = (board: string, name: string, more: Partial<MediaData> = {}) => ({ board, card: { kind: "Image", name, file: name, src: "", ...more } as MediaData });
  const all = [card("Open", "grain.jpg"), card("Posters", "notes.png", { reason: "Heavy grain" }), card("Posters", "grain-two.png"), card("종이 질감", "a.png")];
  const ids = (q: string) => searchAway(q, all, "Open").map((h) => h.id);
  it("finds cards of other boards, a match in the name first, and leaves the open board out", () => {
    expect(ids("grain")).toEqual(["Posters/grain-two.png", "Posters/notes.png"]);
    expect(ids("종이")).toEqual(["종이 질감/a.png"]);
    expect(ids("  ")).toEqual([]);
  });
  it("tells what is called so from what is only about it", () => {
    const hit = (kind: string, id: string, title: string) => ({ kind, id, title, detail: "Motion", icon: "file" }) as Parameters<typeof isNamed>[1];
    expect(isNamed("motion", hit("board", "Motion refs", "Motion refs"))).toBe(true);
    expect(isNamed("motion", hit("page", "wiki/motion-taste.md", "Taste"))).toBe(true);
    expect(isNamed("motion", hit("idea", "1", "Paper"))).toBe(false);
  });
  it("finds ideas by their words and what they are about, open ones first", () => {
    const idea = (line: string, text: string, done = false) => ({ line, text, done, nth: 0, date: "2026-12-15" }) as Idea;
    const ideas = [idea("a", "Paper opener [Posters](tastenote://Posters)", true), idea("b", "Paper cut [[motion]]"), idea("c", "Other")];
    const hits = searchIdeas("paper", ideas);
    expect(hits.map((h) => h.title)).toEqual(["Paper cut", "Paper opener"]);
    expect(hits[1].detail).toBe("Idea · Posters");
    expect(searchIdeas("posters", ideas)).toHaveLength(1);
  });
});
