import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canDuplicate, removeSelection } from "../src/board/model/edit";
import { boardCounts, loadBoard, pushBoard } from "../src/store/boards";
import { type ChangeRecord, textSum } from "../src/store/changes";
import { commitPending } from "../src/store/history";
import { transcriptName } from "../src/store/transcript";
import { createSync } from "../src/store/sync";
import { nodeFs } from "./nodeFs";

// Transcripts follow the rule of saved pages: a subfolder, never a card or an Inbox file.

const TEXT = '---\nof: "a.mp4"\nlanguage: "en-US"\nmade: "2026-12-15"\nby: "claude"\n---\n[0:00.00 - 0:02.00] Hello.\n';
let dir: string;
let root: string;
const at = (f: string) => join(root, "B", f);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tn-said-"));
  root = join(dir, "refs");
  await mkdir(at("Transcripts"), { recursive: true });
  await writeFile(at("a.mp4"), "not really a video");
  await writeFile(at("Transcripts/a.mp4.md"), TEXT);
  await writeFile(at("board.json"), JSON.stringify({ version: 1, nodes: [], edges: [] }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function open() {
  const fs = nodeFs(root);
  const b = await loadBoard(fs, "B");
  const s = { state: { nodes: b.nodes, edges: b.edges }, said: new Set(b.scan.transcripts), inbox: b.inbox, told: 0 };
  const sync = createSync(fs, b, {
    get: () => s.state,
    holds: () => null,
    frozen: () => false,
    inbox: (i) => void (s.inbox = i),
    transcripts: (names) => void ((s.said = names), s.told++),
    changes: () => {},
    apply: (cards, board) => {
      s.state = board ? board(cards ? cards(s.state) : s.state) : cards!(s.state);
      return true;
    },
    replace: () => true,
  });
  return { fs, b, s, sync };
}

describe("the Transcripts folder", () => {
  it("is neither a card nor an Inbox file", async () => {
    const { b } = await open();
    expect(b.nodes).toEqual([]);
    expect(b.inbox.map((i) => i.file)).toEqual(["a.mp4"]);
    expect([...b.scan.transcripts]).toEqual(["a.mp4.md"]);
    expect((await boardCounts(nodeFs(root), "B")).files).toBe(1);
  });
  it("tells the open board when a transcript comes or goes, and only then", async () => {
    const { s, sync } = await open();
    await sync.pull();
    expect(s.told).toBe(0);
    await writeFile(at("Transcripts/a.mp4 (2).md"), TEXT);
    await sync.pull();
    expect([...s.said].sort()).toEqual(["a.mp4 (2).md", "a.mp4.md"]);
    expect(s.told).toBe(1);
  });
});

describe("a card with a transcript", () => {
  const board = async () => {
    await writeFile(at("board.json"), JSON.stringify({ version: 1, nodes: [{ id: "v", type: "media", file: "a.mp4", position: { x: 0, y: 0 }, tw: 280, ar: 0.5625 }], edges: [] }));
    const fs = nodeFs(root);
    return { fs, b: await loadBoard(fs, "B") };
  };
  const named = (names: Set<string>, n: { data: unknown }) => transcriptName(names, (n.data as { file: string }).file);
  it("cannot be copied on the board, so one card stays with one transcript", async () => {
    const { b } = await board();
    expect(b.nodes.map(canDuplicate)).toEqual([false]);
  });
  it("leaves it alone when the board is restored from history", async () => {
    const { fs, b } = await board();
    const sync = createSync(fs, b, { get: () => ({ nodes: b.nodes, edges: b.edges }), holds: () => null, frozen: () => false, inbox: () => {}, transcripts: () => {}, changes: () => {}, apply: () => true, replace: () => true });
    const old = { board: JSON.stringify({ version: 1, nodes: [], edges: [] }), md: new Map([["Transcripts/a.mp4.md", "an older text"]]) };
    expect(await sync.restore(old)).toBe("done");
    expect(await readFile(at("Transcripts/a.mp4.md"), "utf8")).toBe(TEXT);
  });
  it("leaves it where it is when deleted, and finds it again when brought back", async () => {
    const { fs, b } = await board();
    const gone = removeSelection(b.nodes.map((n) => ({ ...n, selected: true })), b.edges);
    const r = await pushBoard(fs, "B", gone.nodes, gone.edges, b.known, b.base);
    expect(await readFile(at("Transcripts/a.mp4.md"), "utf8")).toBe(TEXT);
    await pushBoard(fs, "B", b.nodes, b.edges, r.known, r.pushed);
    const again = await loadBoard(fs, "B");
    expect(named(again.scan.transcripts, again.nodes[0])).toBe("a.mp4.md");
  });
});

const made = (sum: string): ChangeRecord => ({ id: "20261215-101010-abcd", at: "2026-12-15T10:10:10.000Z", tool: "make_transcript", items: [], files: [{ path: "Transcripts/a.mp4.md", sum }] });

describe("undoing Claude's transcript", () => {
  async function withRecord(sum: string) {
    await mkdir(at(".changes"), { recursive: true });
    await writeFile(at(".changes/20261215-101010-abcd.json"), JSON.stringify(made(sum)));
    const o = await open();
    await o.sync.pull();
    return o;
  }
  it("moves the unchanged file out of the folder", async () => {
    const { s, sync } = await withRecord(textSum(TEXT));
    expect(sync.left(s.state, [made(textSum(TEXT))])).toEqual(["yes"]);
    expect(await sync.takeFiles(made(textSum(TEXT)))).toEqual({ changed: true, kept: [] });
    expect(await readdir(at("Transcripts"))).toEqual([]);
    expect(await readFile(at(".changes/20261215-101010-abcd-0.undone"), "utf8")).toBe(TEXT);
    expect([...s.said]).toEqual([]);
    expect(sync.left(s.state, [made(textSum(TEXT))])).toEqual(["no"]);
  });
  it("leaves a file that was changed since", async () => {
    const { sync } = await withRecord("0");
    expect(await sync.takeFiles(made("0"))).toEqual({ changed: false, kept: [{ id: "Transcripts/a.mp4.md", why: "edited" }] });
    expect(await readdir(at("Transcripts"))).toEqual(["a.mp4.md"]);
  });
});

describe("a transcript in the history", () => {
  it("is called a saved transcript", async () => {
    const said: string[] = [];
    await commitPending({
      stage: async () => [{ status: "A" as const, path: "B/Transcripts/a.mp4.md" }],
      log: async () => "abc\x1f2026-12-14T00:00:00Z\x1fme@x\x1fsomething\x1fB\x1f\x1f\x1e",
      show: async () => null,
      files: async () => [],
      commit: async (_paths: string[], message: string) => (said.push(message.split("\n")[0]), true),
    });
    expect(said).toEqual(["Saved a transcript"]);
  });
});
