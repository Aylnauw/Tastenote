import { describe, expect, it } from "vitest";
import { parseTranscript, sliceTranscript, speechWords, stamp, stringifyTranscript, type Transcript, transcriptName } from "./transcript";

const t: Transcript = {
  of: "clip.mp4",
  language: "ko-KR",
  made: "2026-12-15",
  by: "claude",
  lines: [
    { s: 0, e: 2.7, text: "결을 살리고 [흔들림]은 뺀다." },
    { s: 4.02, e: 6.66, text: "두 줄\n한 줄" },
    { s: 3723.4, e: 3725, text: "- 1:00 - not a time" },
  ],
};

describe("transcript", () => {
  it("writes times a person can read", () => {
    expect(stamp(1.2)).toBe("0:01.20");
    expect(stamp(59.999)).toBe("1:00.00");
    expect(stamp(3723.4)).toBe("1:02:03.40");
  });

  it("reads back what it wrote, a line per row", () => {
    const back = parseTranscript(stringifyTranscript(t));
    expect(back).toEqual({ ...t, lines: [t.lines[0], { ...t.lines[1], text: "두 줄 한 줄" }, t.lines[2]] });
  });

  it("is null for anything else", () => {
    const good = stringifyTranscript(t);
    for (const bad of ["", "just words", good.replace("ko-KR", "fr-FR"), `${good}my note\n`, good.replace('by: "claude"', "by: me")]) expect(parseTranscript(bad)).toBeNull();
  });

  it("finds the newest of a card's", () => {
    const names = ["clip.mp4.md", "clip.mp4 (10).md", "clip.mp4 (2).md", "clip 2.mp4.md", "other.md"];
    expect(transcriptName(names, "clip.mp4")).toBe("clip.mp4 (10).md");
    expect(transcriptName(names, "clip 2.mp4")).toBe("clip 2.mp4.md");
    expect(transcriptName(names, "none.mp4")).toBeUndefined();
  });

  it("slices by time and by size, saying where to go on", () => {
    expect(sliceTranscript(t, 3, 100)).toEqual({ text: "[0:04.02 - 0:06.66] 두 줄 한 줄\n", next: null });
    const long = { ...t, lines: Array.from({ length: 4000 }, (_, i) => ({ s: i, e: i + 1, text: "word ".repeat(8) })) };
    const first = sliceTranscript(long);
    expect(first.text.length).toBeLessThanOrEqual(60_000);
    expect(first.next).not.toBeNull();
    const rest = sliceTranscript(long, first.next!);
    expect(rest.text.startsWith(`[${stamp(first.next!)} - `)).toBe(true);
    const huge = { ...t, lines: [{ s: 0, e: 1, text: "a".repeat(70_000) }, { s: 1, e: 2, text: "b" }] };
    expect(sliceTranscript(huge)).toMatchObject({ next: 1 });
    expect(sliceTranscript(huge).text.length).toBeLessThanOrEqual(60_000);
  });

  it("has words for every reason", () => {
    for (const code of ["no-sound", "no-speech", "language", "missing", "unreadable", "tools", "old", "unsupported", "offline", "cancelled", "failed"]) expect(speechWords(code, "ko-KR").length).toBeGreaterThan(5);
    expect(speechWords("language", "ko-KR")).toContain("Korean");
  });
});
