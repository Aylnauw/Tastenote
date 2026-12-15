import { describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import type { BoardNode } from "../board/types";
import { fromFiles, mergeMd, toFiles } from "../store/format";
import { addPage, cardOfPage, titleOf, withTitle, withTitleLine } from "./pageCard";

const load = (md: string, thumbs: string[] = []) =>
  fromFiles({
    board: { version: 1, nodes: [{ id: "media-1", type: "media", position: { x: 0, y: 0 }, file: "a.example.md", tw: 280, ar: 0.75 }], edges: [] },
    md: new Map([["a.example.md", md]]),
    files: new Set(["a.example.md", "board.json"]),
    thumbs: new Set(thumbs),
    fileUrl: (f) => `url:${f}`,
  });
const MD = '---\nkind: "Link"\nsource: "https://a.example/"\ntags: [one]\n---\nmy own words\n';
const card = (r: ReturnType<typeof load>) => r.nodes[0] as Extract<(typeof r.nodes)[number], { type: "media" }>;

describe("a page card", () => {
  it("adds its title to the md and keeps every other byte", () => {
    const out = withTitleLine(MD, 'A "made-up"\n page, 긴 제목');
    expect(out).toBe('---\nkind: "Link"\nsource: "https://a.example/"\ntags: [one]\ntitle: "A \\"made-up\\" page, 긴 제목"\n---\nmy own words\n');
    expect(titleOf(out)).toBe('A "made-up" page, 긴 제목');
    expect(withTitleLine(out, "Another")).toBe(out);
  });
  it("leaves an md without frontmatter's words as they are", () => {
    expect(withTitleLine("just words", "T")).toBe('---\ntitle: "T"\n---\njust words');
  });
  it("saves the title with the card, and the note stays", () => {
    const loaded = load(MD);
    const n = card(loaded);
    const next = { ...n, data: withTitle(n.data, "Made-up Studio") };
    const md = toFiles([next], []).md.get("a.example.md")!;
    expect(titleOf(md)).toBe("Made-up Studio");
    expect(md.endsWith("---\nmy own words\n")).toBe(true);
    expect(md).toContain("tags: [one]");
  });
  it("gives a card that has no md yet one with the title", () => {
    const d = withTitle({ kind: "Link", name: "a.example", file: "a.example.md", src: "", tw: 280, ar: 0.75, verdict: null, source: "https://a.example/", added: "2026-12-14" }, "T");
    expect(d.mdText).toBe('---\nkind: "Link"\nsource: "https://a.example/"\nadded: "2026-12-14"\ntitle: "T"\n---\n');
  });
  it("adds the title to an md that is already on disk, over what was written there meanwhile", () => {
    const ours = withTitleLine(MD, "Made-up Studio");
    expect(mergeMd(MD, ours, MD)).toBe(ours);
    const theirs = MD.replace("my own words", "my own words, changed elsewhere");
    const merged = mergeMd(MD, ours, theirs)!;
    expect(titleOf(merged)).toBe("Made-up Studio");
    expect(merged).toContain("changed elsewhere");
    expect(merged).toContain("tags: [one]");
    // A title someone else gave it stays theirs.
    expect(mergeMd(MD, ours, withTitleLine(MD, "Theirs"))).toBeNull();
  });
  it("shows its picture when there is one, and writes nothing for it", () => {
    const plain = load(MD);
    expect(card(plain).data.src).toBe("");
    const pictured = load(MD, ["a.example.md.png"]);
    expect(card(pictured).data.src).toBe("url:.thumbs/a.example.md.png");
    expect(toFiles(pictured.nodes, pictured.edges)).toEqual(toFiles(plain.nodes, plain.edges));
    expect(toFiles(pictured.nodes, pictured.edges).md.get("a.example.md")).toBe(MD);
  });
});

describe("Add to board", () => {
  const origin = () => card(load(MD, ["a.example.md.png"]));
  const add = (nodes: BoardNode[], edges: Edge[], url: string, title = "Another page") => addPage(nodes, edges, "media-1", url, title, new Set(["a.example.md"]), new Date("2026-12-14T12:00:00"));

  it("makes one card with an arrow from where the browsing started", () => {
    const r = add([origin()], [], "https://b.example/post#part");
    expect(r.added).toBe("b.example-post.md");
    expect(r.nodes).toHaveLength(2);
    expect(r.edges).toEqual([expect.objectContaining({ source: "media-1", target: r.id, sourceHandle: "b", targetHandle: "t", type: "elbow" })]);
    const made = card({ nodes: [r.nodes[1]] } as ReturnType<typeof load>).data;
    expect(made.source).toBe("https://b.example/post#part");
    expect(titleOf(made.mdText)).toBe("Another page");
    expect(toFiles(r.nodes, r.edges).md.get("b.example-post.md")).toContain('added: "2026-12-14"');
    // Below the origin, not on it.
    expect(r.nodes[1].position.y).toBeGreaterThan(r.nodes[0].position.y + 200);
  });
  it("reuses the card of a page already on the board, and does nothing twice", () => {
    const first = add([origin()], [], "https://b.example/post");
    const again = add(first.nodes, first.edges, "https://b.example/post/#other");
    expect(again).toMatchObject({ added: null, id: first.id });
    expect(again.nodes).toBe(first.nodes);
    expect(again.edges).toBe(first.edges);
    // Its arrow removed: only the arrow comes back.
    const arrow = add(first.nodes, [], "https://b.example/post");
    expect(arrow.nodes).toBe(first.nodes);
    expect(arrow.edges).toHaveLength(1);
  });
  it("changes nothing for the page the browsing started on", () => {
    const nodes = [origin()];
    const edges: Edge[] = [];
    const r = add(nodes, edges, "https://a.example#top");
    expect([r.nodes, r.edges, r.added]).toEqual([nodes, edges, null]);
    expect(r.id).toBe("media-1");
  });
});

describe("whose page the panel shows", () => {
  const nodes = () => [card(load(MD, ["a.example.md.png"]))];
  it("is the card with that address, or the opened card before anything was clicked", () => {
    expect(cardOfPage(nodes(), "media-1", "https://a.example/#x", true)?.id).toBe("media-1");
    // A redirect on the way in: still the card's own page.
    expect(cardOfPage(nodes(), "media-1", "https://www.a.example/home", false)?.id).toBe("media-1");
    expect(cardOfPage(nodes(), "media-1", "https://b.example/", true)).toBeNull();
  });
});
