import { describe, expect, it } from "vitest";
import { addIdea, changeIdea, hasIdea, ideaAfter, ideasIn, ideasPath } from "./ideas";
import { buildWiki } from "./wiki";

const PAGE = "# Ideas\n\nSummary: x\nLast updated: 2026-12-01\n\n- [ ] one (2026-12-02)\n- [x] 둘 (2026-12-01)\n- [ ] no date (really)\n  - [ ] below one\n\n```\n- [ ] code\n```\nNotes stay.\n";

describe("ideas", () => {
  it("are the tasks of the page, outside code", () => {
    expect(ideasIn(PAGE).map((i) => [i.text, i.date, i.done])).toEqual([["one", "2026-12-02", false], ["둘", "2026-12-01", true], ["no date (really)", "", false]]);
    expect(ideasIn("- [ ] \n- [ ]\n")).toEqual([]);
  });
  it("go over the others, on one line", () => {
    expect(addIdea(PAGE, " new\n\nthing ", "2026-12-15")).toBe(PAGE.replace("- [ ] one", "- [ ] new thing (2026-12-15)\n- [ ] one"));
    expect(addIdea("# Ideas\n\nSummary: x\n", "a", "2026-12-15")).toBe("# Ideas\n\nSummary: x\n\n- [ ] a (2026-12-15)\n");
    expect(addIdea("", "a", "2026-12-15")).toBe("- [ ] a (2026-12-15)\n");
    expect(addIdea("x\r\n\r\n- [ ] b\r\n", "a", "2026-12-15")).toBe("x\r\n\r\n- [ ] a (2026-12-15)\r\n- [ ] b\r\n");
  });
  it("change and go one at a time, and nothing else does", () => {
    const [one, two] = ideasIn(PAGE);
    expect(changeIdea(PAGE, one, { done: true })).toBe(PAGE.replace("[ ] one", "[x] one"));
    expect(changeIdea(PAGE, two, { done: false })).toBe(PAGE.replace("[x] 둘", "[ ] 둘"));
    expect(changeIdea(PAGE, one, { text: "uno\n$&" })).toBe(PAGE.replace("one (", () => "uno $& ("));
    expect(changeIdea(PAGE, one, { text: "  " })).toBe(PAGE);
    expect(changeIdea(PAGE, two, null)).toBe(PAGE.replace("- [x] 둘 (2026-12-01)\n", ""));
    expect(changeIdea("- [ ] gone", one, null)).toBe("- [ ] gone");
    const twice = "- [ ] a\n- [ ] a\n";
    expect(changeIdea(twice, ideasIn(twice)[1], { done: true })).toBe("- [ ] a\n- [x] a\n");
  });
  it("live on one page: its own, else the one of that name that can be written", () => {
    const at = (...paths: string[]) => ideasPath(buildWiki(paths.map((path) => ({ path, text: "" }))));
    expect([at("wiki/x/Other.md"), at("wiki/x/Ideas.md"), at("wiki/x/Ideas.md", "wiki/me/Ideas.md"), at("sources/Ideas.md")]).toEqual([null, "wiki/x/Ideas.md", "wiki/me/Ideas.md", null]);
  });
});

describe("after the M19 review", () => {
  it("takes away what is under an idea with it, and nothing else", () => {
    const t = "- [ ] one\n- [ ] two\n  - detail of two\n\n  more of two\n\n- [ ] three\n";
    expect(changeIdea(t, { line: "- [ ] two", nth: 0 }, null)).toBe("- [ ] one\n\n- [ ] three\n");
    expect(changeIdea(t, { line: "- [ ] three", nth: 0 }, null)).toBe(t.replace("- [ ] three\n", ""));
  });
  it("knows the other fence inside a code block", () => {
    const t = "```\n~~~\n- [ ] code\n```\n- [ ] real\n";
    expect(ideasIn(t).map((i) => i.text)).toEqual(["real"]);
    expect(addIdea(t, "new", "")).toBe("```\n~~~\n- [ ] code\n```\n- [ ] new\n- [ ] real\n");
  });
  it("follows an idea whose words changed", () => {
    const t = "- [ ] a (2026-12-01)\n- [ ] b\n";
    const was = { line: "- [ ] a (2026-12-01)", nth: 0 };
    const now = changeIdea(t, was, { text: "b" });
    expect(ideaAfter(t, now, was)).toEqual({ line: "- [ ] b (2026-12-01)", nth: 0 });
    expect(hasIdea(now, was)).toBe(false);
  });
});
