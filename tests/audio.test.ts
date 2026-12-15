// Audio cards in the app's own files: taken in, saved, read back.
import { describe, expect, it } from "vitest";
import { fillCopied, placeCopying, placeIncoming } from "../src/ingest/place";
import { AUDIO_AR, kindOf } from "../src/ingest/rules";
import { fromFiles, mediaMd, toFiles } from "../src/store/format";
import { parseMd, stringifyMd } from "../src/store/md";
import { listBoards } from "../src/store/boards";
import { memoryFs } from "../src/store/memoryFs";
import type { MediaData } from "../src/board/types";

const url = (f: string) => `file://${f}`;
const data = (n: { data: unknown }) => n.data as MediaData;

describe("a board of sounds", () => {
  it("has no picture of one in the board list", async () => {
    const fs = memoryFs();
    await fs.writeText("B/board.json", JSON.stringify({ version: 1, nodes: [{ id: "a", type: "media", file: "s.mp3", position: { x: 0, y: 0 } }], edges: [] }));
    await fs.writeText("B/s.mp3", "x");
    expect((await listBoards(fs))[0].thumb).toBeNull();
  });
});

describe("audio", () => {
  it("is every sound format the app takes", () => {
    for (const f of ["a.mp3", "a.M4A", "a.wav", "a.aac", "a.aiff", "a.aif", "a.flac", "a.opus", "a.ogg"]) expect(kindOf(f)).toBe("Audio");
    expect(kindOf("a.mp4")).toBe("Video");
    expect(kindOf("a.mp3.txt")).toBeNull();
  });

  it("makes a wide, low card that plays, when dropped or copied in", () => {
    const [n] = placeIncoming([], [{ type: "file", imported: { file: "song.mp3", size: 9 }, kind: "Audio" }], { x: 0, y: 0 }, { fileUrl: url, taken: new Set() });
    expect(data(n)).toMatchObject({ kind: "Audio", tw: 280, ar: AUDIO_AR, src: "", play: "file://song.mp3" });
    expect(data(n).fit).toBeUndefined();
    expect(Math.round(data(n).tw * data(n).ar)).toBe(64);
    const [copying] = placeCopying([], [{ name: "v.wav", kind: "Audio", token: "t" }], { x: 0, y: 0 });
    expect(data(copying)).toMatchObject({ ar: AUDIO_AR });
    const [filled] = fillCopied([copying], "t", { file: "v.wav", size: 3 }, url);
    expect(data(filled)).toMatchObject({ src: "", play: "file://v.wav" });
  });

  it("is read from a folder as Audio, with its md, and saved back without a byte changed", () => {
    const md = stringifyMd({ kind: "Audio", source: "https://x.example/p", added: "2026-12-14" }, "my note\n");
    expect(parseMd(md).front.kind).toBe("Audio");
    const loaded = fromFiles({ board: "not a board", md: new Map([["s.m4a.md", md]]), files: new Set(["s.m4a", "s.m4a.md"]), fileUrl: url });
    const card = loaded.nodes[0];
    expect(data(card)).toMatchObject({ kind: "Audio", tw: 280, ar: AUDIO_AR, src: "", play: "file://s.m4a", note: "my note\n" });
    expect(mediaMd(data(card))).toBe(md);
    const saved = toFiles(loaded.nodes, loaded.edges);
    const again = fromFiles({ board: saved.board, md: saved.md, files: new Set(["s.m4a", "s.m4a.md"]), fileUrl: url });
    expect(data(again.nodes[0])).toMatchObject({ kind: "Audio", tw: 280, ar: AUDIO_AR });
  });

  it("never saves what playing tells about it", () => {
    const loaded = fromFiles({ board: "not a board", md: new Map(), files: new Set(["s.mp3"]), fileUrl: url });
    const withLength = loaded.nodes.map((n) => ({ ...n, data: { ...n.data, duration: 8 } })) as typeof loaded.nodes;
    const out = toFiles(withLength, []);
    expect(out.board).not.toContain("duration");
    expect(out.board).not.toContain("play");
  });
});
