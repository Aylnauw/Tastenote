import fs from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeRoot } from "./fixtures.js";
import { RefsError, getBoard, getReference, getTaste, listBoards, previewSource, rootDir, search } from "./refs.js";

let root: string;
const writers = ["writeFile", "rename", "rm", "mkdir", "unlink", "appendFile", "copyFile", "rmdir", "symlink", "truncate"] as const;
let spies: ReturnType<typeof vi.spyOn>[];

beforeEach(async () => {
  root = await makeRoot();
  process.env.TASTENOTE_ROOT = root;
  spies = writers.map((w) => vi.spyOn(fs, w));
});
afterEach(async () => {
  const calls = spies.flatMap((s) => s.mock.calls);
  vi.restoreAllMocks();
  delete process.env.TASTENOTE_ROOT;
  await fs.rm(root, { recursive: true, force: true });
  expect(calls).toEqual([]);
});

describe("refs", () => {
  it("uses TASTENOTE_ROOT", () => {
    expect(rootDir()).toBe(root);
  });

  it("lists boards with counts and a warning for a broken board.json", async () => {
    expect(await listBoards()).toEqual([
      { name: "A", cards: 3, steal: 0, skip: 0 },
      { name: "B", cards: 2, steal: 0, skip: 0, warning: expect.any(String) },
    ]);
  });

  it("returns cards with exactly the agreed keys", async () => {
    const b = await getBoard("A");
    expect(b.warning).toBeUndefined();
    expect(b.frames).toEqual(["Warm"]);
    expect(b.memos).toMatchObject([
      { text: "keep grain", frame: "Warm", links: [] },
      { text: "loose idea", frame: null, links: [] },
    ]);
    const sunset = b.cards.find((c) => c.file === "sunset.png")!;
    expect(Object.keys(sunset)).toEqual(["file", "path", "kind", "pins", "earlierNote", "source", "added", "note", "frame", "links", "memos", "extra", "id", "x", "y", "w", "h", "frameId"]);
    expect(sunset).toEqual({
      file: "sunset.png",
      path: `${root}/A/sunset.png`,
      kind: "Image",
      pins: [],
      earlierNote: "Soft light\nand grain",
      source: "https://example.com/Sunset",
      added: "2026-12-01",
      note: "Orange haze note",
      frame: "Warm",
      links: ["loop.mp4"],
      memos: [],
      extra: expect.arrayContaining(["tags: [warm]"]),
      id: "media-1", x: 0, y: 0, w: 200, h: 200, frameId: "frame-1",
    });
    const loop = b.cards.find((c) => c.file === "loop.mp4")!;
    expect(loop).toMatchObject({ kind: "Video", pins: [], earlierNote: null, source: null, note: null, frame: null, links: ["sunset.png"], extra: [] });
    const plain = b.cards.find((c) => c.file === "plain.jpg")!;
    expect(plain).toMatchObject({ pins: [], links: [], frame: null });
  });

  it("builds cards from the folder when board.json is broken", async () => {
    const b = await getBoard("B");
    expect(b.warning).toBeTruthy();
    expect(b.cards.map((c) => c.file)).toEqual(["link.md", "one.png"]);
    expect(b.cards[0]).toMatchObject({ kind: "Link", note: "A saved link" });
    expect(b.cards[1]).toMatchObject({ earlierNote: "crisp" });
  });

  it("returns a reference with its raw md", async () => {
    const r = await getReference("A", "sunset.png");
    expect(r.earlierNote).toBe("Soft light\nand grain");
    expect(r.md).toContain("tags: [warm]");
    expect((await getReference("A", "plain.jpg")).md).toBeNull();
  });

  it("rejects a symlink leaving the root", async () => {
    await expect(getReference("A", "evil.png")).rejects.toBeInstanceOf(RefsError);
  });

  it("rejects bad names and unknown targets", async () => {
    for (const bad of ["..", "a/b", ".hidden", "", "a\\b"]) {
      await expect(getBoard(bad)).rejects.toBeInstanceOf(RefsError);
      await expect(getReference("A", bad)).rejects.toBeInstanceOf(RefsError);
    }
    await expect(getBoard("nope")).rejects.toBeInstanceOf(RefsError);
    await expect(getReference("A", "nope.png")).rejects.toBeInstanceOf(RefsError);
    await expect(getReference("A", "board.json")).rejects.toBeInstanceOf(RefsError);
  });

  it("searches case-insensitively over file, earlier note, note and source", async () => {
    expect((await search("SUNSET")).results.map((c) => c.file)).toEqual(["sunset.png"]);
    expect((await search("grain")).results.map((c) => c.file)).toEqual(["sunset.png"]);
    expect((await search("orange haze")).results.map((c) => c.file)).toEqual(["sunset.png"]);
    expect((await search("crisp")).results[0]).toMatchObject({ board: "B", file: "one.png" });
    expect((await search("", "skip")).results).toEqual([]);
  });

  it("collects taste across boards or for one", async () => {
    expect(await getTaste()).toEqual({
      pins: [],
      earlierNotes: [
        { board: "A", file: "sunset.png", note: "Soft light\nand grain" },
        { board: "B", file: "one.png", note: "crisp" },
      ],
      warnings: [],
    });
    expect((await getTaste("B")).earlierNotes).toHaveLength(1);
  });

  it("skips one unreadable board with a warning instead of failing", async () => {
    await fs.chmod(`${root}/B`, 0o000);
    try {
      const boards = await listBoards();
      expect(boards.find((b) => b.name === "B")).toMatchObject({ cards: 0, warning: expect.any(String) });
      expect(boards.find((b) => b.name === "A")!.cards).toBe(3);
      const taste = await getTaste();
      expect(taste.earlierNotes.map((t) => t.file)).toEqual(["sunset.png"]);
      expect(taste.warnings).toHaveLength(1);
      const found = await search("grain");
      expect(found.results.map((c) => c.file)).toEqual(["sunset.png"]);
      expect(found.warnings).toHaveLength(1);
      await expect(getTaste("B")).rejects.toThrow();
    } finally {
      await fs.chmod(`${root}/B`, 0o755);
    }
  });

  it("previewSource: image itself, thumb for other kinds, null when missing", async () => {
    expect(await previewSource("A", "sunset.png")).toBe(await fs.realpath(`${root}/A/sunset.png`));
    expect(await previewSource("B", "link.md")).toBeNull();
    expect(await previewSource("A", "loop.mp4")).toBe(await fs.realpath(`${root}/A/.thumbs/loop.mp4.png`));
    await expect(previewSource("A", "evil.png")).rejects.toThrow(RefsError);
  });
});
