import { describe, expect, it } from "vitest";
import { lines, spans, tables } from "./preview";

const kinds = (t: string) => lines(t).map((l) => l.kind);
const shown = (line: string) => {
  const hidden = spans(line).flatMap((s) => s.hide).sort((a, b) => b[0] - a[0]);
  return hidden.reduce((s, [a, b]) => s.slice(0, a) + s.slice(b), line);
};

describe("lines", () => {
  it("tells headings, the header block, lists, tasks, quotes and rules apart", () => {
    const t = "# T\n\nSummary: s\nSources: x\nLast updated: 2026-12-14\n\n## A\n- one\n  - two\n- [ ] do\n- [x] done\n1. first\n> quoted\n---\ntext\nSummary: not the header";
    expect(kinds(t)).toEqual(["h1", "blank", "meta", "meta", "meta", "blank", "h2", "li", "li", "task", "task", "num", "quote", "hr", "p", "p"]);
  });
  it("reads the Korean header", () => expect(kinds("# T\n\n요약: a\n출처: b\n마지막 갱신: c")).toEqual(["h1", "blank", "meta", "meta", "meta"]));
  it("says how much of a line is markup", () => {
    const [h, li, task] = lines("### H\n  * x\n- [x] y");
    expect([h.marker, li.marker, li.indent, task.marker, task.checked]).toEqual([4, 2, 2, 6, true]);
    expect([li.from, li.to]).toEqual([6, 11]);
  });
  it("keeps code blocks as code", () => expect(kinds("```\n# no\n- no\n```\n# yes")).toEqual(["fence", "code", "code", "fence", "h1"]));
  it("finds tables, and only with a rule under the head", () => {
    const t = "| a | b |\n|---|---|\n| 1 | [[x\\|y]] |\n\n| not | a table |";
    expect(kinds(t)).toEqual(["table", "table", "table", "blank", "p"]);
    const [table] = tables(lines(t), t);
    expect(table.rows).toEqual([["a", "b"], ["1", "[[x|y]]"]]);
    expect(t.slice(table.from, table.to).split("\n")).toHaveLength(3);
  });
});

describe("spans", () => {
  it("hides the markup of emphasis, code and links", () => {
    expect(shown("**bold** and *it* and `co*de*` and ~~no~~")).toBe("bold and it and co*de* and no");
    expect(shown("[[page]] [[a|label]] [[p#part]] [text](https://x.dev/a_b)")).toBe("page label p#part text");
  });
  it("names what a link points at", () => {
    const [w, l] = spans("[[a|label]] [t](https://x.dev)");
    expect([w.kind, w.target, l.kind, l.url]).toEqual(["wiki", "a", "link", "https://x.dev"]);
  });
  it("keeps the part a link names", () => {
    const [a, b, c] = spans("[[p#A part|x]] [[p#]] [[p#a#b]]");
    expect([a.target, a.part, b.part, c.part]).toEqual(["p", "A part", undefined, "a#b"]);
  });
  it("leaves underscores inside words, lone stars and quoted links alone", () => {
    expect(shown("a_b_c 2 * 3 * 4 `[[x]]`")).toBe("a_b_c 2 * 3 * 4 [[x]]");
    expect(spans("`[[x]]`").map((s) => s.kind)).toEqual(["code"]);
  });
  it("styles what is inside emphasis", () => expect(shown("**see [[a]]**")).toBe("see a"));
});
