import { describe, expect, it } from "vitest";
import { refText } from "../store/refLinks";
import { placeOn } from "./place";

const A = refText("B", "a.png");
/** `^` is the cursor; without one the page has not been touched. */
const put = (text: string, piece = A) => {
  const head = Math.max(0, text.indexOf("^"));
  const t = text.replace("^", "");
  const { from, to, insert } = placeOn(t, head, piece);
  return t.slice(0, from) + insert + t.slice(to);
};

describe("placeOn", () => {
  it("goes to the end of a page nobody is writing on", () => {
    expect(put("# T\n\ntext\n")).toBe(`# T\n\ntext\n\n${A}\n`);
    expect(put("")).toBe(A);
    expect(put("- a\n", "- b")).toBe("- a\n- b\n");
  });
  it("goes after the line being written, whole", () => {
    expect(put("one^ more\n\ntwo")).toBe(`one more\n\n${A}\n\ntwo`);
    expect(put("one\n\n^\n\ntwo")).toBe(`one\n\n${A}\n\ntwo`);
    expect(put("one\n^", A)).toBe(`one\n\n${A}`);
  });
  it("sets pictures side by side, three to a row", () => {
    expect(put(`${A}^`)).toBe(`${A} ${A}`);
    expect(put(`${A} ${A} ${A}\n`)).toBe(`${A} ${A} ${A}\n${A}\n`);
  });
  it("never goes into a table or a block of code", () => {
    expect(put("| a |\n|---|\n| b^ |\n| c |\nend")).toBe(`| a |\n|---|\n| b |\n| c |\n\n${A}\nend`);
    for (const t of ["```\nco^de\n```\nend", "``^`\ncode\n```\nend", "```\ncode\n``^`\nend"]) expect(put(t)).toBe(`\`\`\`\ncode\n\`\`\`\n\n${A}\nend`);
  });
});
