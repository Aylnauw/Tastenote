import { expect, it } from "vitest";
import type { BoardNode, MediaData } from "./types";
import { needsPreview } from "./useClaudePreviews";

const card = (file: string, data: Partial<MediaData>): BoardNode => ({ id: file, type: "media", position: { x: 0, y: 0 }, data: { kind: "Video", name: file, file, src: "", tw: 280, ar: 0.75, verdict: null, ...data } });
const claude = { made: true as const, change: "20261213-100000-a1b2c3", at: "2026-12-13T10:00:00.000Z" };

it("only Claude's own video, PSD and AI cards without a picture get one made", () => {
  expect(needsPreview([
    card("a.mp4", { claude }),
    card("b.psd", { claude, kind: "PSD" }),
    card("mine.mp4", {}),
    card("changed.mp4", { claude: { change: claude.change, at: claude.at } }),
    card("done.mp4", { claude, src: "x" }),
    card("gone.mp4", { claude, missing: true }),
    card("pic.png", { claude, kind: "Image" }),
    card("l.md", { claude, kind: "Link" }),
  ])).toEqual(["a.mp4", "b.psd"]);
});
