import { describe, expect, it } from "vitest";
import { buildWiki } from "./wiki";
import { cleanName, dropIndexLine, indexLine, nameProblem, newPage, planRename, renameLinks, cutIndexLine, moveIndexLine } from "./wikiEdit";

const INDEX = "# Index\n\nRead first.\n\n## Me (`wiki/me/`)\n- [[about-me]]: who\n\n## Projects (`wiki/projects/`)\n- [[A]]: a\n- [[B]]: b\n\n## Study (`wiki/study/`)\n- [[S]]: s\n";

it("a new page has the wiki's header", () => expect(newPage("새 페이지", "2026-12-14")).toBe("# 새 페이지\n\nSummary: \nSources: \nLast updated: 2026-12-14\n"));

describe("the line in _index.md", () => {
  it("goes last under its folder's heading, and nothing else changes", () => {
    const next = indexLine(INDEX, "projects", "새 일", "about it");
    expect(next).toBe(INDEX.replace("- [[B]]: b\n", "- [[B]]: b\n- [[새 일]]: about it\n"));
  });
  it("has no colon without a description, and keeps CRLF", () => {
    expect(indexLine(INDEX, "study", "T", "")).toBe(`${INDEX}- [[T]]\n`);
    expect(indexLine("## Me (`wiki/me/`)\r\n- [[a]]: x\r\n\r\nend", "me", "b", "y")).toBe("## Me (`wiki/me/`)\r\n- [[a]]: x\r\n- [[b]]: y\r\n\r\nend");
  });
  it("gets a heading when the folder has none, also in a file without a last newline", () => {
    expect(indexLine("# Index", "new-things", "N", "n")).toBe("# Index\n\n## New things (`wiki/new-things/`)\n- [[N]]: n\n");
  });
  it("goes under a heading with no lines yet", () => expect(indexLine("## Me (`wiki/me/`)\n\n## B (`wiki/b/`)\n- [[x]]\n", "me", "n", "")).toBe("## Me (`wiki/me/`)\n- [[n]]\n\n## B (`wiki/b/`)\n- [[x]]\n"));
  it("is taken back only while it is the line that was added", () => {
    const line = "- [[새 일]]: about it";
    expect(dropIndexLine(indexLine(INDEX, "projects", "새 일", "about it"), line)).toBe(INDEX);
    expect(dropIndexLine(INDEX, line)).toBe(INDEX);
  });
  it("takes its heading back too when it was added for it", () => {
    const added = indexLine("# Index\n", "new", "N", "n");
    expect(dropIndexLine(added, "- [[N]]: n", "## New (`wiki/new/`)")).toBe("# Index\n");
  });
});

describe("names", () => {
  const wiki = buildWiki([{ path: "wiki/a/한글.md", text: "" }, { path: "log.md", text: "" }, { path: "sources/x/Talk.md", text: "" }]);
  it("are refused when taken, in any case or Unicode form", () => {
    expect(nameProblem("한글".normalize("NFD"), wiki)).toMatch(/already/);
    expect(nameProblem("LOG", wiki)).toMatch(/already/);
    expect(nameProblem("한글", wiki, "wiki/a/한글.md")).toBeNull();
    expect(nameProblem("Talk", wiki)).toBeNull();
  });
  it("are refused when a link or a file could not hold them", () => {
    for (const bad of ["", "  ", "a/b", "a[b", "a]b", "a|b", "a#b", "a\\b", "a:b", ".a", "a\nb", "가".repeat(90)]) expect(nameProblem(bad, wiki), bad).not.toBeNull();
    expect(nameProblem("a b-c (1)", wiki)).toBeNull();
  });
  it("are trimmed and NFC", () => expect(cleanName(`  ${"한글".normalize("NFD")}.md `)).toBe("한글"));
});

describe("a rename", () => {
  it("changes the target of every form of link, and nothing in code", () => {
    const nfd = "한글".normalize("NFD");
    expect(renameLinks(`[[한글]] [[${nfd}|보기]] [[한글#부분]] \`[[한글]]\` [[다른]]\n`, "한글", "새 이름")).toBe("[[새 이름]] [[새 이름|보기]] [[새 이름#부분]] `[[한글]]` [[다른]]\n");
  });
  it("leaves links alone that mean another page of the same name", () => {
    const wiki = buildWiki([{ path: "wiki/a/X.md", text: "" }, { path: "wiki/b/X.md", text: "[[X]]\n" }, { path: "wiki/c.md", text: "[[X]]\n" }]);
    expect(planRename(wiki, "wiki/b/X.md", "Y")).toMatchObject({ pages: [], links: 0 });
    expect(planRename(wiki, "wiki/a/X.md", "Y").links).toBe(2);
  });
  it("names the pages it changes and counts what it leaves", () => {
    const wiki = buildWiki([
      { path: "_index.md", text: "- [[old]]: x\n" },
      { path: "wiki/a/old.md", text: "# old\n\n[[old]] itself\n" },
      { path: "wiki/a/b.md", text: "[[OLD]] and [[old|o]]\n" },
      { path: "wiki/a/c.md", text: "[[else]]\n" },
      { path: "log.md", text: "[[old]] [[old]]\n" },
      { path: "sources/s.md", text: "[[old]]\n" },
    ]);
    const plan = planRename(wiki, "wiki/a/old.md", "new");
    expect(plan.to).toBe("wiki/a/new.md");
    expect([...plan.pages].sort()).toEqual(["_index.md", "wiki/a/b.md", "wiki/a/old.md"]);
    expect([plan.links, plan.left]).toEqual([4, 3]);
  });
});

describe("a page's line in the index", () => {
  const index = "# I\n\n- [[b]] first of all\n\n## A (`wiki/a/`)\n- [[a]]: one\n- [[b|Bee]]: two\n- [[c]]\n  more on c\n\n## B (`wiki/b/`)\n- [[z]]\n";
  it("moves as it is written", () => {
    expect(moveIndexLine(index, "b", "a", "b")).toBe(index.replace("- [[b|Bee]]: two\n", "").replace("- [[z]]\n", "- [[z]]\n- [[b|Bee]]: two\n"));
    expect(moveIndexLine(index, "a", "a", "new")).toContain("\n## New (`wiki/new/`)\n- [[a]]: one\n");
  });
  it("stays where more hangs on it, or where it is not a line of its own", () => {
    for (const name of ["c", "nobody"]) expect(moveIndexLine(index, name, "a", "b")).toBe(index);
    expect(cutIndexLine(index, "c", "a")).toBe(index);
  });
  it("goes with a deleted page", () => expect(cutIndexLine(index, "a", "a")).toBe(index.replace("- [[a]]: one\n", "")));
});
