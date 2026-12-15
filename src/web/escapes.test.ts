import { describe, expect, it } from "vitest";
import { escapesIn } from "./escapes";

const shown = (text: string) => {
  const gone = new Set(escapesIn(text));
  return [...text].filter((_, i) => !gone.has(i)).join("");
};

describe("escapes in the reader", () => {
  it("shows the character, not its backslash", () => {
    expect(shown("\\<script> and 1\\. and \\\\ stays one")).toBe("<script> and 1. and \\ stays one");
  });
  it("leaves code as it is", () => {
    const text = "`a\\<b` x \\[y\\]\n```\n\\<kept>\n```\n\\_z";
    expect(shown(text)).toBe("`a\\<b` x [y]\n```\n\\<kept>\n```\n_z");
  });
});
