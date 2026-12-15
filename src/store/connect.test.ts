import { describe, expect, it } from "vitest";
import { addLink, addToIdea, allLinks, bondOf, cutFromIdea, cutLink, type End, endText, places, plain, plan, splitIdea, type Thing } from "./connect";
import { ideasIn } from "./ideas";
import { buildWiki } from "./wiki";

const A: End = { kind: "page", name: "Alpha" };
const B: End = { kind: "board", board: "Motion refs, Dec" };
const C: End = { kind: "card", board: "모션 [1]", file: "한글, (a) [b] #1.png.md" };

describe("links on a page", () => {
  it("are found again, whatever the names hold", () => {
    for (const e of [A, B, C]) expect(allLinks(`x ${endText(e)}, y`).map((l) => l.end)).toEqual([e.kind === "card" ? { ...e, file: e.file } : e]);
  });
  it("go in the Related line, else in a new one at the foot", () => {
    expect(addLink("# T\n\nText.\n", A)).toBe("# T\n\nText.\n\nRelated: [[Alpha]]\n");
    expect(addLink("# T", A)).toBe("# T\n\nRelated: [[Alpha]]\n");
    expect(addLink("", A)).toBe("Related: [[Alpha]]\n");
    expect(addLink("a\n\nRelated: [[X]]\n\nmore\n", A)).toBe("a\n\nRelated: [[X]], [[Alpha]]\n\nmore\n");
    expect(addLink("Related:\n", A)).toBe("Related: [[Alpha]]\n");
    expect(addLink("a\r\n\r\nRelated: [[X]]\r\nb\r\n", A)).toBe("a\r\n\r\nRelated: [[X]], [[Alpha]]\r\nb\r\n");
    expect(addLink("a\r\nb\r\n", A)).toBe("a\r\nb\r\n\r\nRelated: [[Alpha]]\r\n");
    expect(addLink("```\nRelated: x\n```\n", A)).toBe("```\nRelated: x\n```\n\nRelated: [[Alpha]]\n");
  });
  it("are not made twice", () => {
    expect(addLink("See [[alpha|it]].\n", A)).toBe("See [[alpha|it]].\n");
    expect(addLink(addLink("x\n", C), C)).toBe(addLink("x\n", C));
  });
  it("go out again and leave the page as it was", () => {
    for (const t of ["# T\n\nText.\n", "a\n\nRelated: [[X]]\n\nmore\n", "a\r\n\r\nRelated: [[X]]\r\nb\r\n", "a\r\nb\r\n"]) for (const e of [A, B, C]) expect(cutLink(addLink(t, e), e)).toBe(t);
  });
  it("leave their words in a sentence, everywhere on the page", () => {
    expect(cutLink("See [[Alpha]], [[alpha#Part]] and [[Alpha|the first]].\n\nRelated: [[Alpha]], [[X]]\n", A)).toBe("See Alpha, alpha and the first.\n\nRelated: [[X]]\n");
    expect(cutLink(`On ${endText(B)} now`, B)).toBe("On Motion refs, Dec now");
    expect(cutLink("Related: [[X]], [[Alpha]], [[Y]]", A)).toBe("Related: [[X]], [[Y]]");
    expect(cutLink("`[[Alpha]]` [[Beta]]", A)).toBe("`[[Alpha]]` [[Beta]]");
  });
  it("take a card's picture whole", () => {
    expect(cutLink(`a\n\n!${endText(C)}\n\nb\n`, C)).toBe("a\n\nb\n");
    expect(cutLink(`a !${endText(C)} b`, C)).toBe("a  b");
  });
});

describe("an idea's links", () => {
  it("at its end say what it is about; one in the words stays in them", () => {
    const t = `Try [[Beta]] here ${endText(A)} ${endText(B)}`;
    expect(splitIdea(t).words).toBe("Try [[Beta]] here");
    expect(splitIdea(t).about.map((l) => l.end)).toEqual([A, B]);
    expect(splitIdea("plain")).toEqual({ words: "plain", about: [] });
  });
  it("come and go, and the idea is still one line", () => {
    const t = addToIdea(addToIdea("cut paper", A), C);
    expect(ideasIn(`- [ ] ${t} (2026-12-15)\n`)[0].text).toBe(t);
    expect(addToIdea(t, A)).toBe(t);
    expect(cutFromIdea(t, A)).toBe(addToIdea("cut paper", C));
    expect(cutFromIdea(cutFromIdea(t, A), C)).toBe("cut paper");
    expect(cutFromIdea("like [[Alpha]] but red", A)).toBe("like Alpha but red");
    expect(cutFromIdea("[[Alpha]]", A)).toBe("Alpha");
  });
  it("read as words", () => expect(plain(`- [ ] **Cut** [[Alpha|paper]] ${endText(B)}`)).toBe("Cut paper Motion refs, Dec"));
});

describe("which text holds a link", () => {
  const page = (path: string): Thing => ({ kind: "page", path });
  const idea: Thing = { kind: "idea", idea: { line: "- [ ] a", nth: 0, text: "a" } };
  const board: Thing = { kind: "board", board: "Motion refs, Dec" };
  const card: Thing = { kind: "card", board: "Motion refs, Dec", file: "a.png" };
  const wiki = buildWiki([
    { path: "wiki/a/Alpha.md", text: "[[Beta]] twice [[Beta]]\n- [[Beta]]\n" },
    { path: "wiki/a/Beta.md", text: "Related: [[Alpha]]\n" },
    { path: "_index.md", text: "- [[Alpha]]: x\n" },
    { path: "sources/Old.md", text: "[[Alpha]]" },
    { path: "sources/Alpha.md", text: "" },
  ]);
  it("an idea, else the page it starts from, else the other page", () => {
    expect(plan(page("wiki/a/Alpha.md"), idea)).toMatchObject({ on: idea, end: A });
    expect(plan(page("wiki/a/Alpha.md"), page("wiki/a/Beta.md"), wiki)).toMatchObject({ on: page("wiki/a/Alpha.md") });
    expect(plan(board, page("wiki/a/Alpha.md"))).toMatchObject({ on: page("wiki/a/Alpha.md"), end: B });
    expect(plan(page("sources/Old.md"), page("wiki/a/Beta.md"), wiki)).toMatchObject({ on: page("wiki/a/Beta.md") });
  });
  it("or none, and says why", () => {
    for (const [a, b] of [[board, card], [idea, idea], [page("log.md"), board], [page("_index.md"), card], [idea, { kind: "idea", idea: { line: "- [ ] b", nth: 0, text: "b" } } as Thing]]) expect(plan(a, b)).toHaveProperty("no");
    expect(plan(page("wiki/a/Beta.md"), page("sources/Alpha.md"), wiki)).toHaveProperty("no");
  });
  it("finds every place, on both sides, and which stay", () => {
    const p = places(wiki, page("wiki/a/Alpha.md"), page("wiki/a/Beta.md"));
    expect(p.map((x) => [x.on, x.lines, x.fixed])).toEqual([[page("wiki/a/Alpha.md"), ["Beta twice Beta", "Beta"], null], [page("wiki/a/Beta.md"), ["Related: Alpha"], null]]);
    expect(places(wiki, page("_index.md"), page("wiki/a/Alpha.md"))[0].fixed).toMatch(/index/);
    expect(places(wiki, page("sources/Old.md"), page("wiki/a/Alpha.md"))[0].fixed).toMatch(/only reads/);
    expect(places(wiki, page("wiki/a/Beta.md"), page("sources/Alpha.md"))).toEqual([]);
  });
});

describe("links among words in a Related line", () => {
  it("keeps the words of a link that is part of a sentence, and takes a lone one whole", () => {
    const a: End = { kind: "page", name: "a" };
    expect(cutLink("Related: see [[a|the old study]] for colour\n", a)).toBe("Related: see the old study for colour\n");
    expect(cutLink("Related: [[a]] (why I kept it), [[b]]\n", a)).toBe("Related: a (why I kept it), [[b]]\n");
    expect(cutLink("Related: [[b]], [[a]].\n", a)).toBe("Related: [[b]].\n");
    expect(cutLink("x\n\nRelated: [[a]].\n", a)).toBe("x\n");
  });
});

describe("bondOf", () => {
  const card = (board: string, file: string): Thing => ({ kind: "card", board, file });
  const board = (name: string): Thing => ({ kind: "board", board: name });
  it("finds a way for every two things but a card and its own board, or two ideas", () => {
    expect(bondOf(card("A", "1.png"), card("A", "2.png"))).toBe("arrow");
    expect(bondOf(card("A", "1.png"), card("B", "2.png"))).toBe("through");
    expect(bondOf(board("A"), board("B"))).toBe("through");
    expect(bondOf(board("A"), card("B", "2.png"))).toBe("through");
    expect(bondOf(board("A"), { kind: "page", path: "sources/x.md" })).toBe("through");
    expect(bondOf(board("A"), { kind: "page", path: "wiki/x.md" })).toBe("text");
    expect(bondOf(board("A"), card("A", "1.png"))).toHaveProperty("no");
    expect(bondOf(card("A", "1.png"), card("A", "1.png"))).toHaveProperty("no");
  });
});
