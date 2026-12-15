import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BoardNode } from "../src/board/types";
import { loadBoard, saveBoard, seedDemo } from "../src/store/boards";
import { nodeFs } from "./nodeFs";

// The app no longer sets verdicts or reasons; a restore or a later version may, and the md must merge them as before.
const set = (nodes: BoardNode[], ids: string[], data: object): BoardNode[] => nodes.map((n) => (ids.includes(n.id) && n.type === "media" ? { ...n, data: { ...n.data, ...data } } : n));
const applyVerdict = (nodes: BoardNode[], ids: string[], verdict: "like" | "dislike") => set(nodes, ids, { verdict });
const setReason = (nodes: BoardNode[], id: string, text: string) => set(nodes, [id], { reason: text.trim() ? text : undefined });

const DEMO = "Motion refs, Dec";
const FILE = `${DEMO}/APC_0057.jpg.md`;
let dir: string;
let root: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tastenote-verdict-"));
  root = join(dir, "References");
  await seedDemo(nodeFs(root));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("verdict and reason saved to md", () => {
  it("keeps unknown lines when the verdict changes", async () => {
    const fs = nodeFs(root);
    await writeFile(join(root, FILE), '---\nkind: "Image"\nmood: warm\n# keep me\n---\nbody\n');
    const b = await loadBoard(fs, DEMO);
    await saveBoard(fs, DEMO, applyVerdict(b.nodes, ["img"], "like"), b.edges, b.known);
    const md = (await fs.readText(FILE))!;
    expect(md).toContain("mood: warm");
    expect(md).toContain("# keep me");
    expect(md).toContain('verdict: "like"');
  });

  it("clearing a reason removes only the reason line", async () => {
    const fs = nodeFs(root);
    await writeFile(join(root, FILE), '---\nkind: "Image"\nverdict: "like"\nreason: "soft"\nmood: warm\n---\nbody\n');
    const b = await loadBoard(fs, DEMO);
    await saveBoard(fs, DEMO, setReason(b.nodes, "img", "   "), b.edges, b.known);
    const md = (await fs.readText(FILE))!;
    expect(md).not.toContain("reason");
    expect(md).toContain('verdict: "like"');
    expect(md).toContain("mood: warm");
  });

  it("writes a hand-formatted md back byte for byte when the app changes nothing in it", async () => {
    const fs = nodeFs(root);
    // Odd spacing and quoting the parser still reads: the values parse, so the app has no reason to rewrite the file.
    const hand = '---\nkind:   "Image"\nverdict:   "like"\nreason:   \'soft light\'\n\n# note\n---\nbody\n';
    await writeFile(join(root, FILE), hand);
    const b = await loadBoard(fs, DEMO);
    const img = b.nodes.find((n) => n.id === "img");
    expect(img?.type === "media" && [img.data.verdict, img.data.reason]).toEqual(["like", "soft light"]);
    // A change to another card must not touch this md.
    await saveBoard(fs, DEMO, applyVerdict(b.nodes, ["psd"], "dislike"), b.edges, b.known);
    expect(await fs.readText(FILE)).toBe(hand);
    // Setting the reason it already has changes nothing either.
    await saveBoard(fs, DEMO, setReason(b.nodes, "img", "soft light"), b.edges, b.known);
    expect(await fs.readText(FILE)).toBe(hand);
  });
});

// Ruling (M6 final review): save is a 3-way merge per md. base = what the app last read or wrote,
// ours = the card now, theirs = the md on disk at save time. Fields the app changed win; every
// other field, unknown line and an unchanged body come from disk. Nothing changed: no write.
describe("outside edits while the board is open", () => {
  const OUTSIDE = '---\nkind: "Image"\nreason: "Written by Claude"\ntags: [a]\n---\nNote from outside.\n';

  it("keeps an outside edit when the app then sets a verdict on the same card", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await writeFile(join(root, FILE), OUTSIDE);
    await saveBoard(fs, DEMO, applyVerdict(b.nodes, ["img"], "like"), b.edges, b.known);
    const md = (await fs.readText(FILE))!;
    expect(md).toContain("Written by Claude");
    expect(md).toContain("tags: [a]");
    expect(md).toContain("Note from outside.");
    expect(md).toContain('verdict: "like"');
  });

  it("an outside edit to one field and an app edit to another both survive", async () => {
    const fs = nodeFs(root);
    await writeFile(join(root, FILE), '---\nkind: "Image"\n---\nbody\n');
    const b = await loadBoard(fs, DEMO);
    await writeFile(join(root, FILE), '---\nkind: "Image"\nsource: "https://x.com/a"\n---\nbody\n');
    await saveBoard(fs, DEMO, setReason(b.nodes, "img", "warm grain"), b.edges, b.known);
    const md = (await fs.readText(FILE))!;
    expect(md).toContain('source: "https://x.com/a"');
    expect(md).toContain('reason: "warm grain"');
    expect(md).toContain("body\n");
  });

  it("the app's value wins when both changed the same field", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await writeFile(join(root, FILE), '---\nkind: "Image"\nverdict: "dislike"\nmood: cold\n---\nbody\n');
    await saveBoard(fs, DEMO, applyVerdict(b.nodes, ["img"], "like"), b.edges, b.known);
    const md = (await fs.readText(FILE))!;
    expect(md).toContain('verdict: "like"');
    expect(md).not.toContain("dislike");
    expect(md).toContain("mood: cold");
  });

  it("leaves an outside edit byte for byte when the app changed nothing on that card", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    const hand = "---\nkind:  Image\nreason:   'by hand'\n---\nnote\n";
    await writeFile(join(root, FILE), hand);
    await saveBoard(fs, DEMO, applyVerdict(b.nodes, ["psd"], "dislike"), b.edges, b.known);
    expect(await fs.readText(FILE)).toBe(hand);
  });

  it("two saves in a row after an outside edit keep it", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await writeFile(join(root, FILE), OUTSIDE);
    const liked = applyVerdict(b.nodes, ["img"], "like");
    const k1 = await saveBoard(fs, DEMO, liked, b.edges, b.known);
    const first = (await fs.readText(FILE))!;
    // A second save (e.g. another card moved) must not undo the outside values.
    const k2 = await saveBoard(fs, DEMO, applyVerdict(liked, ["psd"], "dislike"), b.edges, k1);
    expect(await fs.readText(FILE)).toBe(first);
    // Another outside edit after the merged write, then an app change to a different field.
    await writeFile(join(root, FILE), first.replace("Note from outside.", "Second outside note."));
    await saveBoard(fs, DEMO, setReason(applyVerdict(liked, ["psd"], "dislike"), "img", "app reason"), b.edges, k2);
    const md = (await fs.readText(FILE))!;
    expect(md).toContain("Second outside note.");
    expect(md).toContain('reason: "app reason"');
    expect(md).toContain('verdict: "like"');
    expect(md).toContain("tags: [a]");
  });

  it("still writes the md of a card whose md is gone", async () => {
    const fs = nodeFs(root);
    const b = await loadBoard(fs, DEMO);
    await unlink(join(root, FILE));
    await saveBoard(fs, DEMO, applyVerdict(b.nodes, ["img"], "like"), b.edges, b.known);
    expect(await fs.readText(FILE)).toContain('verdict: "like"');
  });
});

describe("an md that cannot be read at save time", () => {
  it("fails the save after writing the rest, and the next save writes it merged", async () => {
    const real = nodeFs(root);
    const b = await loadBoard(real, DEMO);
    await writeFile(join(root, FILE), OUTSIDE_AT_SAVE);
    let broken = true;
    const fs = { ...real, readText: (rel: string) => (broken && rel === FILE ? Promise.reject(new Error("EACCES")) : real.readText(rel)) };
    const nodes = applyVerdict(applyVerdict(b.nodes, ["img"], "like"), ["psd"], "dislike");
    await expect(saveBoard(fs, DEMO, nodes, b.edges, b.known)).rejects.toThrow("APC_0057.jpg.md");
    // The other card's md and board.json were still written.
    expect(await real.readText(`${DEMO}/Liquid.png.md`)).toContain('verdict: "dislike"');
    expect(await real.readText(FILE)).toBe(OUTSIDE_AT_SAVE);
    broken = false;
    await saveBoard(fs, DEMO, nodes, b.edges, b.known);
    const md = (await real.readText(FILE))!;
    expect(md).toContain('verdict: "like"');
    expect(md).toContain("Written by Claude");
  });
});
const OUTSIDE_AT_SAVE = '---\nkind: "Image"\nreason: "Written by Claude"\n---\nNote from outside.\n';
