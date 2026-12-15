import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BoardNode, MediaData } from "../src/board/types";
import { loadBoard, saveBoard, seedDemo } from "../src/store/boards";
import { takeMd, toFiles } from "../src/store/format";
import { parseMd } from "../src/store/md";
import type { Pin } from "../src/store/pins";
import { nodeFs } from "./nodeFs";

const DEMO = "Motion refs, Dec";
const FILE = `${DEMO}/APC_0057.jpg.md`;
const OLD = 'verdict: "like"\nreason: |\n  soft light\n  and grain\n';
const PIN = '  - {"id":"p-a","kind":"steal","text":"grain","x":0.2,"y":0.3}\n';
let dir: string;
let root: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tastenote-pins-"));
  root = join(dir, "References");
  await seedDemo(nodeFs(root));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const card = (nodes: BoardNode[]) => (nodes.find((n) => n.id === "img")!.data as MediaData);
const withPins = (nodes: BoardNode[], pins: Pin[]) => nodes.map((n) => (n.id === "img" && n.type === "media" ? { ...n, data: { ...n.data, pins } } : n));

describe("pins through the app's load and save", () => {
  it("loads pins, saves a new one, and keeps verdict and reason byte for byte", async () => {
    const fs = nodeFs(root);
    await writeFile(join(root, FILE), `---\nkind: "Image"\n${OLD}pins:\n${PIN}---\nnote\n`);
    const b = await loadBoard(fs, DEMO);
    expect(card(b.nodes).pins).toEqual([{ id: "p-a", kind: "steal", text: "grain", x: 0.2, y: 0.3 }]);
    const added: Pin = { id: "p-b", kind: "skip", text: "흔들림 빼기" };
    await saveBoard(fs, DEMO, withPins(b.nodes, [...card(b.nodes).pins!, added]), b.edges, b.known);
    const md = (await fs.readText(FILE))!;
    expect(md).toContain(OLD);
    expect(md).toContain(PIN);
    expect(parseMd(md).front.pins?.map((p) => p.text)).toEqual(["grain", "흔들림 빼기"]);
  });

  it("removing the last pin leaves the rest of the file", async () => {
    const fs = nodeFs(root);
    await writeFile(join(root, FILE), `---\nkind: "Image"\n${OLD}pins:\n${PIN}---\nnote\n`);
    const b = await loadBoard(fs, DEMO);
    await saveBoard(fs, DEMO, withPins(b.nodes, []), b.edges, b.known);
    expect(await fs.readText(FILE)).toBe(`---\nkind: "Image"\n${OLD}---\nnote\n`);
  });

  it("writes an untouched card with pins back byte for byte", async () => {
    const fs = nodeFs(root);
    const hand = `---\nkind:   "Image"\npins:\n# mine\n${PIN}---\nbody\n`;
    await writeFile(join(root, FILE), hand);
    const b = await loadBoard(fs, DEMO);
    expect(toFiles(b.nodes, b.edges).md.get("APC_0057.jpg.md")).toBe(hand);
  });

  it("takes pins from disk and keeps one the app has not saved yet", async () => {
    const fs = nodeFs(root);
    const before = `---\nkind: "Image"\npins:\n${PIN}---\n`;
    await writeFile(join(root, FILE), before);
    const b = await loadBoard(fs, DEMO);
    const mine: Pin = { id: "p-m", kind: "skip", text: "mine" };
    const d = { ...card(b.nodes), pins: [...card(b.nodes).pins!, mine] };
    const disk = before.replace("---\n", "---\n").replace(PIN, `${PIN}  - {"id":"p-d","kind":"steal","text":"disk"}\n`);
    expect(takeMd(d, before, disk).pins?.map((p) => p.id)).toEqual(["p-a", "p-d", "p-m"]);
    const gone = takeMd(card(b.nodes), before, '---\nkind: "Image"\n---\n');
    expect(gone.pins).toBeUndefined();
  });
});
