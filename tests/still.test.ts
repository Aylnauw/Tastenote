import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nodeFs } from "./nodeFs";
import { nodeRect } from "../src/board/model/rects";
import { loadBoard, pushBoard } from "../src/store/boards";
import { addStill } from "../src/media/result";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tn-still-"));
  await mkdir(join(dir, "B"));
  await writeFile(join(dir, "B", "a.mp4"), "video");
  await writeFile(join(dir, "B", "a.mp4.md"), '---\nkind: "Video"\nsource: "https://made-up.example/v"\n---\n');
  await writeFile(join(dir, "B", "board.json"), JSON.stringify({ version: 1, nodes: [{ id: "v1", type: "media", file: "a.mp4", position: { x: 0, y: 0 }, tw: 360, ar: 0.5625 }], edges: [] }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("a saved frame", () => {
  it("is one card to the right and one arrow, with the video, time and source in its md", async () => {
    const fs = nodeFs(dir);
    const b = await loadBoard(fs, "B");
    await writeFile(join(dir, "B", "a at 0m13.40s.png"), "png");
    const r = addStill(b.nodes, b.edges, { origin: "v1", file: "a at 0m13.40s.png", bytes: 3, time: 13.4 }, (f) => f, new Date(2026, 11, 15));
    expect([r.nodes.length, r.edges.length]).toEqual([2, 1]);
    const made = r.nodes.find((n) => n.id === r.id)!;
    expect(made.position.x).toBeGreaterThan(360);
    // Level with the video, in the video's shape: the arrow runs straight.
    const [from, to] = [nodeRect(r.nodes, "v1"), nodeRect(r.nodes, r.id)];
    expect(to.y + to.h / 2).toBeCloseTo(from.y + from.h / 2, 0);
    expect(made.data).toMatchObject({ ar: 0.5625 });
    expect(r.edges[0]).toMatchObject({ source: "v1", target: r.id });
    await pushBoard(fs, "B", r.nodes, r.edges, b.known, b.base);
    const md = await readFile(join(dir, "B", "a at 0m13.40s.png.md"), "utf8");
    expect(md).toContain('kind: "Image"');
    expect(md).toContain('source: "https://made-up.example/v"');
    expect(md).toContain('added: "2026-12-15"');
    expect(md).toContain('frame_of: "a.mp4"\nframe_time: 13.4\n');
  });

  const hit = (a: ReturnType<typeof nodeRect>, b: ReturnType<typeof nodeRect>) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const still = (i: number) => ({ origin: "v1", file: `a ${i}.png`, bytes: 3, time: i });

  it.each([0.5625, 1, 16 / 9])("never lands on its video or another still, however many are saved (shape %f)", async (ar) => {
    const b = await loadBoard(nodeFs(dir), "B");
    let nodes = b.nodes.map((n) => (n.type === "media" ? { ...n, data: { ...n.data, ar } } : n)) as typeof b.nodes;
    let edges = b.edges;
    for (let i = 1; i <= 8; i++) {
      const r = addStill(nodes, edges, still(i), (f) => f);
      const at = nodeRect(r.nodes, r.id);
      expect(r.nodes.filter((n) => n.id !== r.id && hit(at, nodeRect(r.nodes, n.id))).map((n) => n.id), `still ${i}`).toEqual([]);
      ({ nodes, edges } = r);
    }
  });

  it("does not land on a video that sits in a frame", async () => {
    const b = await loadBoard(nodeFs(dir), "B");
    const frame = { id: "f1", type: "frame", position: { x: 0, y: 0 }, width: 420, height: 300, data: { title: "F" } } as unknown as (typeof b.nodes)[number];
    let nodes = [frame, ...b.nodes.map((n) => ({ ...n, parentId: "f1", position: { x: 30, y: 40 } }))] as typeof b.nodes;
    let edges = b.edges;
    for (let i = 1; i <= 5; i++) {
      const r = addStill(nodes, edges, still(i), (f) => f);
      expect(hit(nodeRect(r.nodes, r.id), nodeRect(r.nodes, "v1")), `still ${i}`).toBe(false);
      ({ nodes, edges } = r);
    }
  });
});
