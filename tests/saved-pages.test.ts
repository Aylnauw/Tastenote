import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadBoard, saveBoard } from "../src/store/boards";
import { commitPending } from "../src/store/history";
import type { MediaData } from "../src/board/types";
import { type Incoming, placeIncoming } from "../src/ingest/place";
import { nodeFs } from "./nodeFs";

let root: string;
afterAll(() => rm(root, { recursive: true, force: true }));

const MD = '---\nkind: "Link"\nsource: "https://a.example/"\n---\nmy own words\n';
const BOARD = { version: 1, nodes: [{ id: "media-1", type: "media", position: { x: 0, y: 0 }, file: "a.example.md", tw: 280, ar: 0.75 }], edges: [] };

describe("saved pages on disk", () => {
  it("are never cards or Inbox files, and belong to their card", async () => {
    root = await mkdtemp(join(tmpdir(), "tastenote-saved-"));
    await mkdir(join(root, "B", "Saved pages"), { recursive: true });
    await writeFile(join(root, "B", "a.example.md"), MD);
    await writeFile(join(root, "B", "board.json"), JSON.stringify(BOARD));
    for (const f of ["a.example.pdf", "a.example (2).pdf", "a.example.md", "gone-card.md"]) await writeFile(join(root, "B", "Saved pages", f), "# saved\n");
    const fs = nodeFs(root);
    const b = await loadBoard(fs, "B");
    expect(b.inbox).toEqual([]);
    expect(b.nodes).toHaveLength(1);
    expect(b.nodes[0].data).toMatchObject({ saved: { pdf: "a.example (2).pdf", md: "a.example.md" }, note: "my own words\n" });
    // Saving the board writes nothing of this into the card's md or board.json.
    await saveBoard(fs, "B", b.nodes, b.edges, b.known);
    expect(await readFile(join(root, "B", "a.example.md"), "utf8")).toBe(MD);
    expect(await readFile(join(root, "B", "board.json"), "utf8")).not.toContain("saved");
  });
  it("are not looked at when the board is rebuilt from its files", async () => {
    await writeFile(join(root, "B", "board.json"), "broken");
    const b = await loadBoard(nodeFs(root), "B");
    expect(b.nodes.map((n) => (n.type === "media" ? n.data.file : n.id))).toEqual(["a.example.md"]);
  });
});

describe("saved text in the history", () => {
  it("is not called a change to a card's note", async () => {
    const said: string[] = [];
    const repo = {
      stage: async () => [{ status: "A" as const, path: "B/Saved pages/a.example.md" }],
      log: async () => "abc\x1f2026-12-14T00:00:00Z\x1fme@x\x1fsomething\x1fB\x1f\x1f\x1e",
      show: async () => null,
      files: async () => [],
      commit: async (_paths: string[], message: string) => (said.push(message.split("\n")[0]), true),
    };
    await commitPending(repo);
    expect(said).toEqual(["Saved a page's text"]);
  });
});

describe("which links contact their site", () => {
  const place = (item: Incoming) => placeIncoming([], [item], { x: 0, y: 0 }, { fileUrl: (f) => f, taken: new Set() })[0].data as MediaData;
  it("only one pasted or dropped now, never one read from disk or the Inbox", () => {
    expect(place({ type: "link", url: "https://a.example/" }).fetch).toBe(true);
    expect(place({ type: "link", url: "https://a.example/", file: "a.example.md" }).fetch).toBeUndefined();
    expect(place({ type: "link", url: "https://a.example/", mdText: MD }).fetch).toBeUndefined();
  });
});
