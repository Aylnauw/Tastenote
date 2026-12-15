import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boardLooks, byColor, COLORS, colorShare, distance, type Look, LOOKS, nameOf, picturedCards, type Seen, similar, wantedColor } from "../src/store/look";
import { nodeFs } from "./nodeFs";

const print = (...v: number[]) => Buffer.from(new Float32Array(v).buffer).toString("base64");
const seen = (file: string, colors: [string, number][], v = [0, 0]): Seen => ({ board: "B", file, picture: file, look: { colors, print: print(...v) } });

describe("colors", () => {
  it("names each swatch by its own name", () => {
    expect(COLORS.map((c) => nameOf(c.swatch))).toEqual(COLORS.map((c) => c.name));
  });
  it("names dark and pale shades by their hue", () => {
    expect([nameOf("#0d2b66"), nameOf("#b8d0ff"), nameOf("#101418"), nameOf("#f7f5f0"), nameOf("#5a3a1e")]).toEqual(["blue", "blue", "black", "white", "brown"]);
  });
  it("reads the short hex form too", () => {
    expect([wantedColor("#fff"), wantedColor("#2AC"), wantedColor("#ff")]).toEqual([{ hex: "#ffffff" }, { hex: "#22aacc" }, null]);
  });
  it("reads a color asked for in English, Korean or hex", () => {
    expect([wantedColor("Blue"), wantedColor("파란색"), wantedColor("grey"), wantedColor("#2255CC")]).toEqual([{ name: "blue" }, { name: "blue" }, { name: "gray" }, { hex: "#2255cc" }]);
    expect([wantedColor("blue sky"), wantedColor("#12"), wantedColor("")]).toEqual([null, null, null]);
  });
  it("finds those that carry it, most first, and leaves out a speck", () => {
    const all = [seen("a", [["#2255cc", 0.3]]), seen("b", [["#1a44aa", 0.7], ["#ffffff", 0.3]]), seen("c", [["#2255cc", 0.05], ["#cc2222", 0.95]])];
    expect(byColor({ name: "blue" }, all).map((s) => [s.file, s.share])).toEqual([["b", 0.7], ["a", 0.3]]);
    expect(colorShare(all[0].look, { hex: "#2456c8" })).toBeCloseTo(0.3);
  });
});

describe("alike", () => {
  it("orders by distance and leaves out itself and prints that cannot be compared", () => {
    const me = seen("me", [], [1, 0]);
    const all = [me, seen("far", [], [0, 1]), seen("near", [], [0.9, 0.1]), seen("odd", [], [1, 0, 0])];
    expect(similar(me, all).map((s) => s.file)).toEqual(["near", "far"]);
    expect(distance(print(1, 0), print(1, 0))).toBe(0);
  });
});

describe("a board's looks", () => {
  let root: string;
  const at = (f: string) => join(root, "B", f);
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "tn-looks-"));
    await mkdir(at(".thumbs"), { recursive: true });
    for (const f of ["a.png", "clip.mp4", "talk.wav", "bare.mp4", ".thumbs/clip.mp4.png", ".thumbs/link.md.png", "link.md"]) await writeFile(at(f), "x");
    const nodes = ["a.png", "clip.mp4", "talk.wav", "bare.mp4", "link.md", "gone.png"].map((file, i) => ({ id: `n${i}`, type: "media", file }));
    await writeFile(at("board.json"), JSON.stringify({ version: 1, nodes: [...nodes, { id: "m", type: "memo" }], edges: [] }));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const look: Look = { colors: [["#000000", 1]], print: print(1) };

  it("takes each card's picture: the image, or the preview", async () => {
    expect((await picturedCards(nodeFs(root), "B")).map((c) => c.picture)).toEqual(["a.png", ".thumbs/clip.mp4.png", ".thumbs/link.md.png"]);
  });
  it("looks once, again only for a changed picture, and skips what cannot be read", async () => {
    const asked: string[][] = [];
    const run = async (_b: string, pictures: string[]) => (asked.push(pictures), pictures.map((p) => (p.includes("link") ? null : look)));
    expect((await boardLooks(nodeFs(root), run, "B")).map((s) => s.file)).toEqual(["a.png", "clip.mp4"]);
    await boardLooks(nodeFs(root), run, "B");
    await utimes(at("a.png"), new Date(), new Date(Date.now() + 5000));
    await boardLooks(nodeFs(root), run, "B");
    // The unreadable one is tried again each time; the others only when changed.
    expect(asked).toEqual([["a.png", ".thumbs/clip.mp4.png", ".thumbs/link.md.png"], [".thumbs/link.md.png"], ["a.png", ".thumbs/link.md.png"]]);
    expect(Object.keys(JSON.parse(await readFile(at(LOOKS), "utf8")).items)).toEqual([".thumbs/clip.mp4.png", "a.png"]);
  });
});

describe("stamps", () => {
  it("are the same from the app (whole milliseconds) and Claude's server (fractions)", async () => {
    const at = (mtimeMs: number) => ({
      list: async (rel: string) => (rel === "B" ? [{ name: "a.png", isDir: false, size: 7, mtimeMs }, { name: "board.json", isDir: false, size: 1, mtimeMs }] : []),
      readText: async () => JSON.stringify({ nodes: [{ id: "1", type: "media", file: "a.png" }] }),
      writeText: async () => {},
    });
    const app = await picturedCards(at(1765760000123) as never, "B");
    const server = await picturedCards(at(1765760000123.7) as never, "B");
    expect(server[0].stamp).toBe(app[0].stamp);
  });
});

describe("when the helper or a picture goes wrong", () => {
  let root: string;
  const at = (f: string) => join(root, "B", f);
  const names = (n: number) => Array.from({ length: n }, (_, i) => `p${String(i).padStart(2, "0")}.png`);
  const look = (rev?: number): Look => ({ colors: [["#000000", 1]], print: print(1), ...(rev === undefined ? {} : { rev }) });
  const setup = async (files: string[]) => {
    await mkdir(at(".thumbs"), { recursive: true });
    for (const f of files) await writeFile(at(f), "x");
    await writeFile(at("board.json"), JSON.stringify({ version: 1, nodes: files.map((file, i) => ({ id: `n${i}`, type: "media", file })), edges: [] }));
  };
  const cacheKeys = async () => Object.keys(JSON.parse(await readFile(at(LOOKS), "utf8")).items).sort();
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "tn-looks2-"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("a helper that fails on the second batch keeps the first batch's pictures", async () => {
    const files = names(25);
    await setup(files);
    let calls = 0;
    const run = async (_b: string, pictures: string[]) => {
      calls++;
      if (calls === 1) return pictures.map(() => look());
      throw new Error("helper died");
    };
    await expect(boardLooks(nodeFs(root), run, "B")).rejects.toThrow("helper died");
    expect(await cacheKeys()).toEqual(files.slice(0, 20));
    // The next try asks only for the five that are left.
    const asked: string[][] = [];
    await boardLooks(nodeFs(root), async (_b, p) => (asked.push(p), p.map(() => look())), "B");
    expect(asked).toEqual([files.slice(20)]);
  });

  it("one picture that takes the helper down is skipped, and the rest of the board is looked at", async () => {
    const files = names(5);
    await setup(files);
    const run = async (_b: string, pictures: string[]) => {
      if (pictures.includes("p02.png")) throw new Error("crash");
      return pictures.map(() => look());
    };
    const got = await boardLooks(nodeFs(root), run, "B");
    expect(got.map((s) => s.file)).toEqual(["p00.png", "p01.png", "p03.png", "p04.png"]);
    expect(await cacheKeys()).toEqual(["p00.png", "p01.png", "p03.png", "p04.png"]);
  });

  it("a helper that fails on every picture is an error, not an empty board", async () => {
    await setup(names(3));
    await expect(boardLooks(nodeFs(root), async () => { throw new Error("no helper"); }, "B")).rejects.toThrow("no helper");
  });

  it("a print of another Vision revision is made again, not dropped", async () => {
    const files = names(3);
    await setup(files);
    await boardLooks(nodeFs(root), async (_b, p) => p.map(() => look(1)), "B");
    const asked: string[][] = [];
    // The helper now answers with revision 2: the first call (one picture) tells which revision is current.
    const run = async (_b: string, p: string[]) => (asked.push(p), p.map(() => look(2)));
    const got = await boardLooks(nodeFs(root), run, "B");
    expect(got).toHaveLength(3);
    expect(asked.flat().sort()).toEqual(files);
    expect(Object.values(JSON.parse(await readFile(at(LOOKS), "utf8")).items).map((v) => (v as { rev: number }).rev)).toEqual([2, 2, 2]);
    // And now nothing is asked.
    asked.length = 0;
    await boardLooks(nodeFs(root), run, "B");
    expect(asked.flat()).toEqual([]);
  });

  it("two runs on one board at once look at each picture once", async () => {
    const files = names(6);
    await setup(files);
    const asked: string[] = [];
    const run = async (_b: string, p: string[]) => {
      asked.push(...p);
      await new Promise((r) => setTimeout(r, 20));
      return p.map(() => look());
    };
    const [a, b] = await Promise.all([boardLooks(nodeFs(root), run, "B"), boardLooks(nodeFs(root), run, "B")]);
    expect(asked.sort()).toEqual(files);
    expect([a.length, b.length]).toEqual([6, 6]);
  });

  it("a source that changed behind an unchanged preview is looked at again", async () => {
    await setup(["clip.mp4", ".thumbs/clip.mp4.png"].filter((f) => !f.startsWith(".thumbs")));
    await writeFile(at(".thumbs/clip.mp4.png"), "x");
    const asked: string[][] = [];
    const run = async (_b: string, p: string[]) => (asked.push(p), p.map(() => look()));
    await boardLooks(nodeFs(root), run, "B");
    await boardLooks(nodeFs(root), run, "B");
    await writeFile(at("clip.mp4"), "a longer, replaced video");
    await boardLooks(nodeFs(root), run, "B");
    expect(asked).toEqual([[".thumbs/clip.mp4.png"], [".thumbs/clip.mp4.png"]]);
  });
});
