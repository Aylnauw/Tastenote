import { expect, it } from "vitest";
import { noteSize, textSize } from "./measure";

// Widths as the app draws them (system font, Playwright): the box never cuts the words and is at most a quarter wider.
it.each([
  ["Try next", "large", 95], ["Motion ideas for the opener", "medium", 241], ["WHAT WORKS", "large", 182], ["little illicit fill", "small", 84],
  ["다음에 해 볼 것", "large", 164], ["Beat 1: 0.3 s, then hold (12 frames)", "medium", 302], ["Summary", "medium", 84], ["- Keep the white frame wide", "medium", 245],
] as [string, "small" | "medium" | "large", number][])("%s %s", (text, size, drawn) => {
  const { w } = textSize(text, size);
  expect(w).toBeGreaterThanOrEqual(drawn + 16);
  expect(w).toBeLessThanOrEqual(drawn * 1.25 + 20);
});

it("a short note stays 184 square, a long one grows", () => {
  expect(noteSize("Short")).toEqual({ w: 184, h: 184 });
  expect(noteSize("word ".repeat(120)).w).toBe(360);
});
