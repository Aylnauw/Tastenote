import { describe, expect, it } from "vitest";
import { claudeLines, type PageChange, pageChangeTitle, parsePageChange, replacedText, undoIndex, undoText } from "./wikiChanges";

const rec = (before: string | null, after: string, extra: Partial<PageChange> = {}): PageChange => ({ version: 1, id: "20261214-150000-a1b2c3", at: "2026-12-14T06:00:00.000Z", path: "wiki/a/p.md", before, after, ...extra });

describe("undo of an edit", () => {
  const r = rec("a\r\nb\r\nc", "a\r\nB\r\nc");
  it("gives the exact bytes back", () => expect(undoText(r, "a\r\nB\r\nc")).toEqual({ next: "a\r\nb\r\nc", kept: false }));
  it("keeps the user's lines elsewhere", () => expect(undoText(r, "a\r\nB\r\nc, mine")).toEqual({ next: "a\r\nb\r\nc, mine", kept: false }));
  it("leaves a line the user changed since", () => expect(undoText(r, "a\r\nB, mine\r\nc")).toEqual({ next: "a\r\nB, mine\r\nc", kept: true }));
  it("does nothing twice, or to a page that is gone", () => {
    expect(undoText(r, "a\r\nb\r\nc")).toEqual({ next: "a\r\nb\r\nc", kept: false });
    expect(undoText(r, null)).toEqual({ next: null, kept: false });
  });
});

describe("undo of a new page", () => {
  const r = rec(null, "# p\n");
  it("takes away what is as Claude made it, and only that", () => {
    expect(undoText(r, "# p\n")).toEqual({ next: null, kept: false });
    expect(undoText(r, "# p\n\nmine")).toEqual({ next: "# p\n\nmine", kept: true });
  });
  const index = { before: "## A (`wiki/a/`)\n- [[x]]", after: "## A (`wiki/a/`)\n- [[x]]\n- [[p]]: about", line: "- [[p]]: about" };
  it("finds its line under the page's new name", () => {
    expect(undoIndex(index, "- [[x]]\n- [[renamed]]: about\n", "renamed")).toBe("- [[x]]\n");
  });
  it("takes its line back: the exact bytes, or just the line when others changed the index", () => {
    expect(undoIndex(index, index.after)).toBe(index.before);
    expect(undoIndex(index, `${index.after}\n- [[y]]`)).toBe("## A (`wiki/a/`)\n- [[x]]\n- [[y]]");
    expect(undoIndex(index, "- [[p]]: reworded by the user")).toBe("- [[p]]: reworded by the user");
  });
});

describe("marks", () => {
  it("are on the lines Claude wrote that are still as it wrote them", () => {
    const r = rec("a\nb\nc\n", "a\nB\nnew\nc\n");
    expect(claudeLines([r], "a\nB\nnew\nc\n")).toEqual([1, 2]);
    expect(claudeLines([r], "top\na\nB, mine\nnew\nc\n")).toEqual([3]);
    expect(claudeLines([rec(null, "# p\ntext\n")], "# p\ntext\n")).toEqual([]);
  });
  it("ignore line endings and changes undone", () => {
    expect(claudeLines([rec("a\r\nb\r\n", "a\r\nB\r\n")], "a\nB\n")).toEqual([1]);
    expect(claudeLines([rec("a\nb\n", "a\nB\n")], "a\nb\n")).toEqual([]);
  });
});

it("says what it did", () => {
  expect(pageChangeTitle(rec("a\nb\n", "a\nB\n"))).toBe("Claude changed 1 line");
  expect(pageChangeTitle(rec("a\n", "a\nx\ny\n"))).toBe("Claude added 2 lines");
  expect(pageChangeTitle(rec("a\nx\n", "a\n"))).toBe("Claude removed 1 line");
  expect(pageChangeTitle(rec(null, "x"))).toBe("Claude made this page");
});

it("shows the words it replaced or removed", () => {
  expect(replacedText(rec("a\r\n- my words\r\nc\r\n", "a\r\n- new\r\nc\r\n"))).toBe("- my words");
  expect(replacedText(rec("a\nx\ny\nb\n", "a\nb\n"))).toBe("x\ny");
  expect(replacedText(rec("a\n", "a\nb\n"))).toBe("");
  expect(replacedText(rec(null, "a\n"))).toBe("");
});

it("reads only whole records of pages it may write", () => {
  const r = rec("a", "b");
  expect(parsePageChange(r)).toEqual(r);
  for (const bad of [null, { ...r, version: 2 }, { ...r, id: "../x" }, { ...r, path: "rules/r.md" }, { ...r, path: "_index.md" }, { ...r, after: 1 }, { ...r, index: { line: 1 } }]) expect(parsePageChange(bad)).toBeNull();
});
