import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getBoard, getReference, getTaste, listBoards, previewSource, search } from "./refs.js";

let root: string;
const media = (id: string, file: string) => ({ id, type: "media", file, position: { x: 0, y: 0 }, tw: 200, ar: 1 });
async function board(name: string, nodes: object[], edges: object[], files: Record<string, string> = {}) {
  const dir = join(root, name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, "board.json"), JSON.stringify({ version: 1, nodes, edges }));
  for (const [f, text] of Object.entries(files)) await fs.writeFile(join(dir, f), text);
}
const edge = (id: string, source: string, target: string) => ({ id, source, target, sourceHandle: null, targetHandle: null });

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-fix-"));
  process.env.TASTENOTE_ROOT = root;
});
afterEach(async () => {
  delete process.env.TASTENOTE_ROOT;
  await fs.rm(root, { recursive: true, force: true });
});

describe("earlier notes", () => {
  it("lists only reasons with words in them, whatever the verdict", async () => {
    await board("R", [media("m1", "none.png"), media("m2", "blank.png"), media("m3", "warm.png")], [], {
      "none.png": "x",
      "blank.png": "x",
      "warm.png": "x",
      "blank.png.md": '---\nverdict: "like"\nreason: "  "\n---\n',
      "warm.png.md": '---\nverdict: "dislike"\nreason: "warm"\n---\n',
    });
    expect(await listBoards()).toEqual([{ name: "R", cards: 3, steal: 0, skip: 0 }]);
    expect((await getTaste()).earlierNotes).toEqual([{ board: "R", file: "warm.png", note: "warm" }]);
  });
});

describe("memo connections", () => {
  it("links memos and cards both ways", async () => {
    await board("M", [media("m1", "a.png"), media("m2", "b.png"), { id: "n1", type: "memo", position: { x: 0, y: 0 }, data: { text: "why" } }, { id: "n2", type: "memo", position: { x: 0, y: 0 }, data: { text: "free" } }], [edge("e1", "n1", "m2"), edge("e2", "m1", "n1")]);
    const b = await getBoard("M");
    expect(b.memos).toMatchObject([
      { text: "why", frame: null, links: ["b.png", "a.png"] },
      { text: "free", frame: null, links: [] },
    ]);
    expect(b.cards.find((c) => c.file === "a.png")).toMatchObject({ links: [], memos: [0] });
    expect(b.cards.find((c) => c.file === "b.png")).toMatchObject({ links: [], memos: [0] });
  });
});

describe("kind follows the app", () => {
  it("a hand-edited kind: Link on an image is Image; kind: Image on an md is Link", async () => {
    await board("K", [media("m1", "a.png"), media("m2", "foo.md")], [], {
      "a.png": "x",
      "a.png.md": '---\nkind: "Link"\n---\n',
      "foo.md": '---\nkind: "Image"\n---\nhi\n',
    });
    const b = await getBoard("K");
    expect(b.cards.find((c) => c.file === "a.png")!.kind).toBe("Image");
    expect(b.cards.find((c) => c.file === "foo.md")!.kind).toBe("Link");
    expect(await previewSource("K", "foo.md")).toBeNull();
    expect(await previewSource("K", "a.png")).toBe(await fs.realpath(join(root, "K", "a.png")));
  });
  it("keeps a real hand-set kind", async () => {
    await board("K2", [media("m1", "a.bin")], [], { "a.bin": "x", "a.bin.md": '---\nkind: "PSD"\n---\n' });
    expect((await getBoard("K2")).cards[0].kind).toBe("PSD");
  });
});

describe("NFC and NFD names", () => {
  const nfc = "레퍼런스.png".normalize("NFC");
  const nfd = nfc.normalize("NFD");
  it("finds an NFD card by an NFC argument and the reverse", async () => {
    await board("B1", [media("m1", nfd)], [], { [nfd]: "x", [`${nfd}.md`]: '---\nreason: "좋아"\n---\n' });
    expect((await getReference("B1", nfc)).earlierNote).toBe("좋아");
    expect((await getReference("B1", nfd)).earlierNote).toBe("좋아");
    await board("B2", [media("m1", nfc)], [], { [nfc]: "x" });
    expect((await getReference("B2", nfd)).file).toBe(nfc);
  });
  it("finds a board by either form", async () => {
    const name = "보드".normalize("NFD");
    await board(name, [media("m1", "a.png")], [], { "a.png": "x" });
    expect((await getBoard("보드".normalize("NFC"))).cards).toHaveLength(1);
    expect((await getReference("보드".normalize("NFC"), "a.png")).file).toBe("a.png");
  });
  it("searches across forms", async () => {
    await board("B3", [media("m1", nfd)], [], { [nfd]: "x" });
    expect((await search("레퍼".normalize("NFC"))).results).toHaveLength(1);
    expect((await search("레퍼".normalize("NFD"))).results).toHaveLength(1);
  });
});
