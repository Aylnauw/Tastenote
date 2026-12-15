import { describe, expect, it } from "vitest";
import cases from "../../tests/wiki-access.json";
import { accessOf, buildWiki, linksIn, nameKey, openPageName, pageHead, pageName, searchPages } from "./wiki";

const page = (path: string, text = `# ${pageName(path)}\n`) => ({ path, text });

describe("access", () => {
  it.each(cases as [string, string][])("%s is %s", (path, access) => expect(accessOf(path)).toBe(access));
});

describe("links", () => {
  it("take the name before | and #, and skip code", () => {
    const text = "[[a]] `[[b]]` ``x ` [[b2]]``\n```\n[[c]]\n```\n~~~\n[[c2]]\n~~~\n[[d|shown]] [[e#part]] [[ f ]] [[]] [x](y)";
    expect(linksIn(text).map((l) => l.target)).toEqual(["a", "d", "e", "f"]);
  });
  it("say where they are", () => {
    const text = "한글 [[가]] end";
    const [l] = linksIn(text);
    expect(text.slice(l.start, l.end)).toBe("[[가]]");
  });
  it("an unclosed fence holds the rest of the page", () => expect(linksIn("```\n[[a]]\n[[b]]")).toEqual([]));
  it("an unmatched backtick is just a character", () => expect(linksIn("it's ` here [[a]]").map((l) => l.target)).toEqual(["a"]));
});

describe("the page header", () => {
  it("reads both languages", () => {
    expect(pageHead("# T\n\nSummary: s\nSources: x\n")).toEqual({ title: "T", summary: "s" });
    expect(pageHead("# 제목\n\n요약: 한 줄\n")).toEqual({ title: "제목", summary: "한 줄" });
  });
  it("is empty without one, also with CRLF and a BOM", () => {
    expect(pageHead("text")).toEqual({ title: "", summary: "" });
    expect(pageHead("\uFEFF# T\r\nSummary: s\r\n")).toEqual({ title: "T", summary: "s" });
  });
});

describe("the wiki", () => {
  const nfd = "한글".normalize("NFD");
  const wiki = buildWiki([
    page("_index.md", "# Index\n- [[x]] one\n- [[한글]] two"),
    page("wiki/a/x.md", "# X\n\nSummary: first\n\n[[한글]] [[Missing]] [[x]]"),
    page(`wiki/a/${nfd}.md`),
    page("wiki/b/Upper Case.md", "# U\n[[x]]"),
    page("history/x.md", "# old [[upper case]]"),
  ]);

  it("answers an NFC link with an NFD file name, and ignores case", () => {
    expect(wiki.resolve("한글")).toBe(`wiki/a/${nfd}.md`);
    expect(wiki.resolve("UPPER CASE")).toBe("wiki/b/Upper Case.md");
    expect(nameKey(nfd)).toBe(nameKey("한글"));
  });
  it("prefers a wiki page over a read-only one of the same name", () => expect(wiki.resolve("x")).toBe("wiki/a/x.md"));
  it("lists the pages that link to a page, each once, without itself", () => {
    expect(wiki.backlinks("wiki/a/x.md")).toEqual(["_index.md", "wiki/b/Upper Case.md"]);
    expect(wiki.backlinks(`wiki/a/${nfd}.md`)).toEqual(["_index.md", "wiki/a/x.md"]);
  });
  it("lists a page's broken links", () => expect(wiki.broken("wiki/a/x.md")).toEqual(["Missing"]));
  it("leaves hidden files out, whatever it is given", () => expect(buildWiki([page("rules/a.md")]).pages.size).toBe(0));

  it("finds by name and text, titles first, pages before read-only ones", () => {
    const found = searchPages(wiki, "first");
    expect(found.map((h) => h.path)).toEqual(["wiki/a/x.md"]);
    expect(found[0].line).toBe("Summary: first");
    expect(searchPages(wiki, "upper").map((h) => h.path)).toEqual(["wiki/b/Upper Case.md", "history/x.md"]);
    expect(searchPages(wiki, "  ")).toEqual([]);
  });

  it("indexes and searches 500 pages in under 100 ms each", () => {
    const files = Array.from({ length: 500 }, (_, i) =>
      page(`wiki/a/page-${i}.md`, `# Page ${i}\n\nSummary: 한 줄 ${i}\n\n${`- 긴 문장 [[page-${(i + 1) % 500}]] and words\n`.repeat(40)}`),
    );
    let t = performance.now();
    const w = buildWiki(files);
    expect(performance.now() - t).toBeLessThan(100);
    t = performance.now();
    expect(searchPages(w, "긴 문장 words").length).toBe(30);
    expect(performance.now() - t).toBeLessThan(100);
    expect(w.backlinks("wiki/a/page-1.md")).toEqual(["wiki/a/page-0.md"]);
  });
});

it("calls the index and the log by their own names, and other pages by their file", () => {
  expect(["_index.md", "log.md", "wiki/me/about-me.md", "history/log.md"].map(openPageName)).toEqual(["Index", "Log", "about-me", "log"]);
});
