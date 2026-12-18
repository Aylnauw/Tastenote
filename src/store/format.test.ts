import { describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import { demoEdges, demoNodes } from "../board/demo";
import { type BoardNode, type MediaData, MEMO_COLORS } from "../board/types";
import { setStyle, updateData } from "../board/model/edit";
import { fromFiles, looseInbox, mdName, parseMd, planWrites, stringifyMd, toFiles, unusedItems, usedFiles, type BoardFile } from "./format";

const media = (id: string, d: Partial<MediaData> & { file: string }, extra: Partial<BoardNode> = {}): BoardNode =>
  ({
    id,
    type: "media",
    position: { x: 0, y: 0 },
    data: { kind: "Image", name: d.file, src: "", tw: 100, ar: 1, verdict: null, ...d },
    ...extra,
  }) as BoardNode;

/** Everything `toFiles` wrote, read back as a folder that holds every referenced file. */
function reload(nodes: BoardNode[], edges: Edge[], urls: Record<string, string> = {}, drop: string[] = []) {
  const { board, md } = toFiles(nodes, edges);
  const files = new Set<string>(md.keys());
  for (const n of board.nodes) {
    if (n.type !== "media") continue;
    files.add(n.file);
    if (n.thumb) files.add(n.thumb);
  }
  for (const f of drop) files.delete(f);
  return fromFiles({ board: JSON.parse(JSON.stringify(board)), md, files, fileUrl: (f) => urls[f] ?? `asset://${f}` });
}

describe("toFiles / fromFiles", () => {
  it("keeps that a living video link shows its whole page, and only while it lives", () => {
    const link = (d: Partial<MediaData>) => toFiles([media("a", { kind: "Link", file: "a.md", source: "https://youtu.be/aqz-KE-bpKQ", ...d })], []);
    expect(link({ live: true, whole: true }).board.nodes[0]).toMatchObject({ live: true, whole: true });
    expect(link({ whole: true }).board.nodes[0]).not.toHaveProperty("whole");
    const { board, md } = link({ live: true, whole: true });
    const back = fromFiles({ board, md, files: new Set(md.keys()), fileUrl: (f) => f }).nodes[0].data as MediaData;
    expect(back).toMatchObject({ live: true, whole: true });
  });
  it("roundtrips the demo board", () => {
    const urls: Record<string, string> = {};
    for (const n of demoNodes) {
      if (n.type !== "media") continue;
      urls[n.data.thumb ?? n.data.file] = n.data.src;
    }
    const out = reload(demoNodes, demoEdges, urls);
    const written = toFiles(demoNodes, demoEdges).md;
    // Normalised the way loading defines it: selection and playback are UI state, a card's name
    // is its file name (link: md name without ".md"), comments load at zIndex 1000, and media
    // carry the md text they were read from.
    const expected = demoNodes.map((n) => {
      const { selected: _s, ...rest } = n;
      if (rest.type === "comment") return { ...rest, zIndex: 1000 };
      if (rest.type !== "media") return rest;
      const { playing: _p, ...data } = rest.data;
      const name = data.kind === "Link" ? data.file.replace(/\.md$/, "") : data.file;
      return { ...rest, data: { ...data, name, mdText: written.get(mdName(data)) } };
    });
    expect(out.broken).toBe(false);
    expect(out.inbox).toEqual([]);
    expect(out.nodes).toEqual(expected);
    expect(out.edges).toEqual(demoEdges);
  });

  it("keeps the demo's frame zIndex and every field the user can edit", () => {
    const out = reload(demoNodes, demoEdges);
    const byId = new Map(out.nodes.map((n) => [n.id, n]));
    expect(byId.get("frame")!.zIndex).toBe(demoNodes[0].zIndex);
    const vid = byId.get("vid")!.data as MediaData;
    expect(vid.pins?.map((p) => p.kind)).toEqual(["steal", "steal"]);
    expect(vid.pins?.[1]).toMatchObject({ x: 0.2, y: 0.75 });
    expect(byId.get("memo")!.width).toBe(184);
  });

  it("seeds no made-up sources: no source line in any demo md", () => {
    const { md } = toFiles(demoNodes, demoEdges);
    for (const [name, text] of md) expect(text, name).not.toMatch(/^source:/m);
    const out = reload(demoNodes, demoEdges);
    for (const n of out.nodes) if (n.type === "media") expect(n.data.source, n.id).toBeUndefined();
  });

  it("strips UI fields", () => {
    const nodes: BoardNode[] = [
      { id: "m", type: "memo", position: { x: 1, y: 2 }, selected: true, dragging: true, measured: { width: 10, height: 10 },
        data: { text: "", author: "A", fresh: true } },
      { id: "c", type: "comment", position: { x: 1, y: 2 }, zIndex: 1000, data: { author: "A", text: "", fresh: true } },
      media("v", { file: "v.mp4", kind: "Video", playing: true, missing: true, src: "asset://v.mp4" }, { selected: true }),
    ];
    const { board } = toFiles(nodes, []);
    const json = JSON.stringify(board);
    for (const key of ["fresh", "selected", "playing", "measured", "dragging", "zIndex", "missing", "src", "verdict"]) {
      expect(json).not.toContain(`"${key}"`);
    }
    expect(board.version).toBe(1);
  });

  it("puts card values in the md and nowhere else", () => {
    const { board, md } = toFiles([media("a", { file: "a.jpg", verdict: "like", reason: "r", source: "s", added: "2026-12-09", note: "body" })], []);
    expect([...md.keys()]).toEqual(["a.jpg.md"]);
    expect(md.get("a.jpg.md")).toBe('---\nkind: "Image"\nverdict: "like"\nreason: "r"\nsource: "s"\nadded: "2026-12-09"\n---\nbody');
    expect(JSON.stringify(board)).not.toContain('"reason"');
  });

  it("same stem, different ext", () => {
    const { md } = toFiles([media("a", { file: "x.jpg" }), media("b", { file: "x.png" })], []);
    expect([...md.keys()].sort()).toEqual(["x.jpg.md", "x.png.md"]);
  });

  it("writes no caption text or facts to board.json; pixel and file size are never saved", () => {
    const n = media("a", { file: "a.jpg", px: { w: 640, h: 480 }, bytes: 56_000 });
    const { board } = toFiles([n], []);
    const json = JSON.stringify(board);
    for (const key of ["meta", "facts", "px", "bytes"]) expect(json).not.toContain(`"${key}"`);
    // So learning a card's pixel size after load changes nothing a save would write.
    expect(toFiles([n], [])).toEqual(toFiles([media("a", { file: "a.jpg" })], []));
  });

  it("loads an older board.json with meta and facts, ignoring them", () => {
    const out = fromFiles({
      board: { version: 1, nodes: [{ id: "a", type: "media", position: { x: 0, y: 0 }, file: "a.jpg", tw: 1, ar: 1,
        meta: "1080×1920 · 0:27", facts: [["File", "25.5 MB"]] }], edges: [] },
      md: new Map(),
      files: new Set(["a.jpg"]),
      fileUrl: (f) => f,
    });
    const d = out.nodes[0].data as Record<string, unknown>;
    expect(d.meta).toBeUndefined();
    expect(d.facts).toBeUndefined();
    expect(JSON.stringify(toFiles(out.nodes, []).board)).not.toContain("25.5 MB");
  });

  it("takes a card's file size from the listing", () => {
    const out = fromFiles({
      board: { version: 1, nodes: [
        { id: "a", type: "media", position: { x: 0, y: 0 }, file: "a.jpg", tw: 1, ar: 1 },
        { id: "l", type: "media", position: { x: 0, y: 0 }, file: "post.md", thumb: "post.jpg", tw: 1, ar: 1 },
      ], edges: [] },
      md: new Map(),
      files: new Set(["a.jpg", "post.md", "post.jpg"]),
      sizes: new Map([["a.jpg", 56_000], ["post.md", 40], ["post.jpg", 9_000]]),
      fileUrl: (f) => f,
    });
    expect((out.nodes[0].data as MediaData).bytes).toBe(56_000);
    // A link's md is not the reference: no file size.
    expect((out.nodes[1].data as MediaData).bytes).toBeUndefined();
  });

  it("missing original", () => {
    const out = reload([media("a", { file: "gone.jpg", verdict: "like" })], [], {}, ["gone.jpg"]);
    expect(out.nodes).toHaveLength(1);
    const d = out.nodes[0].data as MediaData;
    expect(d.missing).toBe(true);
    expect(d.verdict).toBe("like");
    // Saving it again keeps the entry.
    expect(toFiles(out.nodes, []).board.nodes.map((n) => n.id)).toEqual(["a"]);
  });
});

describe("copying cards", () => {
  it("are not written, nor their connectors, and do not change what a save would write", () => {
    const a = media("a", { file: "a.jpg" });
    const c = media("c", { file: "", copying: "t" });
    const e = { id: "e", source: "a", target: "c" } as Edge;
    const { board } = toFiles([a, c], [e]);
    expect(board.nodes.map((n) => n.id)).toEqual(["a"]);
    expect(board.edges).toEqual([]);
    expect(toFiles([a, c], [e])).toEqual(toFiles([a], []));
  });
});

describe("md", () => {
  it("md keeps body and survives odd names", () => {
    const file = "골든 아워, 1 🎬.jpg";
    const reason = 'He said "cut": here\nsecond line: ok\n---\nend';
    const note = "# Notes\n\n---\nkey: not front\n";
    const out = reload([media("a", { file, verdict: "dislike", reason, source: "x: y", note })], []);
    const d = out.nodes[0].data as MediaData;
    expect(d).toMatchObject({ file, name: file, verdict: "dislike", reason, source: "x: y", note, src: `asset://${file}` });
    expect(d.missing).toBeUndefined();
    expect(out.known.has(`${file}.md`)).toBe(true);
  });

  it("roundtrips front and body", () => {
    const front = { kind: "Link" as const, verdict: "like" as const, reason: "a\"b\\c", source: "https://x.y/?a=1&b=2" };
    expect(parseMd(stringifyMd(front, "body\n"))).toEqual({ front, body: "body\n" });
    expect(parseMd(stringifyMd({}, ""))).toEqual({ front: {}, body: "" });
  });

  it("omits empty values", () => {
    expect(stringifyMd({ reason: "", verdict: undefined }, "n")).toBe("---\n---\nn");
  });

  it("reads hand-edited frontmatter", () => {
    expect(parseMd("---\nverdict: like\nreason: Fast cut\n---\nnotes")).toEqual({
      front: { verdict: "like", reason: "Fast cut" },
      body: "notes",
    });
  });

  it("ends frontmatter only at a line of its own", () => {
    expect(parseMd("---\nreason: wait---\nsource: s\n---\nb")).toEqual({ front: { reason: "wait---", source: "s" }, body: "b" });
    expect(parseMd("---\r\nverdict: like\r\n---\r\nb")).toEqual({ front: { verdict: "like" }, body: "b" });
  });

  it("keeps rejected values of known keys and unknown lines verbatim, in order", () => {
    expect(parseMd("---\nverdict: maybe\nkind: Gif\ntags: a\n# note\n---\n").front).toEqual({
      extra: ["verdict: maybe", "kind: Gif", "tags: a", "# note"],
    });
    expect(stringifyMd({ verdict: "like", extra: ["tags: a", "  - b"] }, "x")).toBe('---\nverdict: "like"\ntags: a\n  - b\n---\nx');
  });

  it("treats text without frontmatter as body", () => {
    expect(parseMd("just notes\n---\n")).toEqual({ front: {}, body: "just notes\n---\n" });
    expect(parseMd("---\nno closing line")).toEqual({ front: {}, body: "---\nno closing line" });
  });

  it("names md after the original, links keep theirs", () => {
    expect(mdName({ kind: "Video", file: "clip.mp4" })).toBe("clip.mp4.md");
    expect(mdName({ kind: "Link", file: "Golden Hour, post 1.md" })).toBe("Golden Hour, post 1.md");
  });

  it("never names an md after an original, even if the md claims Link", () => {
    expect(mdName({ kind: "Link", file: "x.jpg" })).toBe("x.jpg.md");
    const out = fromFiles({
      board: { version: 1, nodes: [{ id: "a", type: "media", position: { x: 0, y: 0 }, file: "x.jpg", tw: 1, ar: 1, meta: "", facts: [] }], edges: [] },
      md: new Map([["x.jpg.md", '---\nkind: "Link"\n---\n']]),
      files: new Set(["x.jpg", "x.jpg.md"]),
      fileUrl: (f) => f,
    });
    expect((out.nodes[0].data as MediaData).kind).toBe("Image");
    expect([...toFiles(out.nodes, []).md.keys()]).toEqual(["x.jpg.md"]);
  });
});

describe("hand-edited md", () => {
  const raw = "---\nkind: Image\ntags: [a, b]\nverdict: dislike\nrating: 4\nreason: \"Too slow\"\n---\nmy notes\n";
  const load = () =>
    fromFiles({
      board: { version: 1, nodes: [{ id: "a", type: "media", position: { x: 0, y: 0 }, file: "a.jpg", tw: 1, ar: 1, meta: "", facts: [] }], edges: [] },
      md: new Map([["a.jpg.md", raw]]),
      files: new Set(["a.jpg", "a.jpg.md"]),
      fileUrl: (f) => f,
    });

  it("writes an untouched card's md back exactly as read", () => {
    const out = load();
    const { md } = toFiles(out.nodes, out.edges);
    expect(md.get("a.jpg.md")).toBe(raw);
    expect(planWrites(md, out.known)).toEqual([]);
  });

  it("keeps unknown frontmatter keys when the app changes the verdict", () => {
    const out = load();
    const nodes = updateData<MediaData>(out.nodes, "a", { verdict: "like" });
    const text = toFiles(nodes, out.edges).md.get("a.jpg.md")!;
    expect(text).toBe('---\nkind: "Image"\nverdict: "like"\nreason: "Too slow"\ntags: [a, b]\nrating: 4\n---\nmy notes\n');
    expect(planWrites(new Map([["a.jpg.md", text]]), out.known)).toEqual(["a.jpg.md"]);
    // And it reads back the same.
    const again = fromFiles({ board: toFiles(nodes, []).board, md: new Map([["a.jpg.md", text]]), files: new Set(["a.jpg"]), fileUrl: (f) => f });
    expect(again.nodes[0].data).toMatchObject({ verdict: "like", reason: "Too slow", note: "my notes\n" });
    expect(toFiles(again.nodes, []).md.get("a.jpg.md")).toBe(text);
  });

  it("never puts the md text in board.json", () => {
    expect(JSON.stringify(toFiles(load().nodes, []).board)).not.toContain("rating");
  });
});

describe("planWrites", () => {
  it("planWrites only changed", () => {
    const next = new Map([["a.jpg.md", "A"], ["b.jpg.md", "B2"], ["c.jpg.md", "C"]]);
    const known = new Map([["a.jpg.md", "A"], ["b.jpg.md", "B"]]);
    expect(planWrites(next, known)).toEqual(["b.jpg.md", "c.jpg.md"]);
  });

  it("writes nothing right after a load of what the app wrote", () => {
    const { md } = toFiles(demoNodes, demoEdges);
    const out = reload(demoNodes, demoEdges);
    expect(planWrites(toFiles(out.nodes, out.edges).md, out.known)).toEqual([]);
    expect(out.known).toEqual(md);
  });
});

describe("two cards on one original (item 6)", () => {
  const read = '---\nkind: "Image"\nadded: "2026-12-02"\n---\n';
  const pin = { id: "p-1", kind: "steal" as const, text: "the overshoot" };
  const same = (extra: Partial<MediaData>) => [media("a", { file: "x.png", mdText: read, added: "2026-12-02" }), media("b", { file: "x.png", mdText: read, added: "2026-12-02", ...extra })];

  it("the second card's pins and note are saved when only it changed", () => {
    const md = toFiles(same({ pins: [pin], note: "second words\n" }), []).md.get("x.png.md")!;
    expect(parseMd(md).front.pins).toEqual([pin]);
    expect(parseMd(md).body).toBe("second words\n");
  });

  it("the first card's still win when only it changed, and when neither did the text stays as read", () => {
    const nodes = same({});
    nodes[0] = media("a", { file: "x.png", mdText: read, added: "2026-12-02", note: "first\n" });
    expect(parseMd(toFiles(nodes, []).md.get("x.png.md")!).body).toBe("first\n");
    expect(toFiles(same({}), []).md.get("x.png.md")).toBe(read);
  });
});

describe("fromFiles cleanup", () => {
  const board = (nodes: unknown[], edges: unknown[] = []) => ({ version: 1, nodes, edges });
  const load = (b: unknown, files: string[] = [], md: Record<string, string> = {}) =>
    fromFiles({ board: b, md: new Map(Object.entries(md)), files: new Set(files), fileUrl: (f) => `asset://${f}` });

  it("new files go to inbox", () => {
    const b = board([{ id: "a", type: "media", position: { x: 0, y: 0 }, file: "a.jpg", tw: 100, ar: 1, meta: "", facts: [] }]);
    const out = load(b, [
      "board.json", "board.json.20261209-101500.bak", ".DS_Store", ".board.json.tmp",
      "a.jpg", "a.jpg.md", "new.mov", "new.mov.md", "idea.md",
    ]);
    expect(out.inbox.map((i) => i.file)).toEqual(["idea.md", "new.mov"]);
    expect(out.inbox[0]).toMatchObject({ name: "idea" });
    expect(out.inbox[1]).toMatchObject({ name: "new.mov", src: "" });
  });

  it("looseInbox lists every loose file, also those a card uses; usedFiles names what cards use", () => {
    const files = new Set(["board.json", "a.jpg", "a.jpg.md", "post.md", "post.jpg", "new.mov"]);
    const nodes = fromFiles({
      board: board([
        { id: "a", type: "media", position: { x: 0, y: 0 }, file: "a.jpg", tw: 100, ar: 1, meta: "", facts: [] },
        { id: "l", type: "media", position: { x: 0, y: 0 }, file: "post.md", thumb: "post.jpg", tw: 100, ar: 1, meta: "", facts: [] },
      ]),
      md: new Map([["post.md", '---\nkind: "Link"\n---\n']]),
      files,
      fileUrl: (f) => f,
    }).nodes;
    expect(looseInbox(files, (f) => f).map((i) => i.file)).toEqual(["a.jpg", "new.mov", "post.jpg", "post.md"]);
    expect([...usedFiles(nodes)].sort()).toEqual(["a.jpg", "a.jpg.md", "post.jpg", "post.md"]);
  });

  it("looseInbox shows a video by its preview, never by the original", () => {
    const src = (file: string, thumbs: string[]) => looseInbox(new Set([file]), (f) => `asset://${f}`, new Set(thumbs))[0].src;
    expect(src("new.mov", ["new.mov.png"])).toBe("asset://.thumbs/new.mov.png");
    expect(src("new.mov", [])).toBe("");
    expect(src("art.psd", ["art.psd.png"])).toBe("asset://.thumbs/art.psd.png");
    expect(src("a.jpg", [])).toBe("asset://a.jpg");
    expect(src("song.mp3", [])).toBe("");
    expect(src("post.md", [])).toBe("");
  });

  it("a deleted card's file is in the Inbox at once, and gone from it when the card is back (round 13)", () => {
    const files = new Set(["a.jpg", "a.jpg.md", "b.jpg"]);
    const raw = (id: string, file: string) => ({ id, type: "media", position: { x: 0, y: 0 }, file, tw: 100, ar: 1, meta: "", facts: [] });
    const all = fromFiles({ board: board([raw("a", "a.jpg"), raw("b", "b.jpg")]), md: new Map(), files, fileUrl: (f) => f }).nodes;
    const loose = looseInbox(files, (f) => f);
    expect(unusedItems(loose, all)).toEqual([]);
    expect(unusedItems(loose, all.filter((n) => n.id !== "a")).map((i) => i.file)).toEqual(["a.jpg"]);
    expect(unusedItems(loose, [])).toBe(loose);
  });

  it("does not count a link's thumb or md as new", () => {
    const b = board([{ id: "l", type: "media", position: { x: 0, y: 0 }, file: "post.md", thumb: "post.jpg", tw: 100, ar: 1, meta: "", facts: [] }]);
    const out = load(b, ["post.md", "post.jpg"], { "post.md": '---\nkind: "Link"\n---\n' });
    expect(out.inbox).toEqual([]);
    expect(out.nodes[0].data).toMatchObject({ kind: "Link", name: "post", src: "asset://post.jpg", thumb: "post.jpg" });
  });

  it("drops bad references", () => {
    const b = board(
      [
        { id: "f", type: "frame", position: { x: 0, y: 0 }, width: 100, height: 100, data: { title: "F" } },
        { id: "kid", type: "memo", parentId: "f", position: { x: 1, y: 1 }, data: { text: "k", author: "A" } },
        { id: "orphan", type: "memo", parentId: "nobody", position: { x: 5, y: 6 }, data: { text: "o", author: "A" } },
        { id: "w", type: "widget", position: { x: 0, y: 0 }, data: {} },
        { id: "loopA", type: "frame", parentId: "loopB", position: { x: 0, y: 0 }, data: { title: "A" } },
        { id: "loopB", type: "frame", parentId: "loopA", position: { x: 0, y: 0 }, data: { title: "B" } },
      ],
      [
        { id: "ok", source: "kid", target: "orphan", sourceHandle: "r", targetHandle: "l" },
        { id: "dead", source: "kid", target: "w", sourceHandle: "r", targetHandle: "l" },
        { id: "gone", source: "x", target: "y", sourceHandle: "r", targetHandle: "l" },
      ],
    );
    const out = load(b);
    expect(out.broken).toBe(false);
    expect(out.nodes.map((n) => n.id)).not.toContain("w");
    const byId = new Map(out.nodes.map((n) => [n.id, n]));
    expect(byId.get("kid")!.parentId).toBe("f");
    expect(byId.get("orphan")!.parentId).toBeUndefined();
    expect(byId.get("orphan")!.position).toEqual({ x: 5, y: 6 });
    // A parent loop is cut so React Flow gets a tree.
    expect(byId.get("loopA")!.parentId === undefined || byId.get("loopB")!.parentId === undefined).toBe(true);
    expect(out.edges.map((e) => e.id)).toEqual(["ok"]);
    expect(out.edges[0]).toMatchObject({ type: "elbow" });
  });

  it("sorts parents first and restacks frames", () => {
    const b = board([
      { id: "kid", type: "frame", parentId: "outer", position: { x: 1, y: 1 }, data: { title: "In" } },
      { id: "outer", type: "frame", position: { x: 0, y: 0 }, data: { title: "Out" } },
      { id: "c", type: "comment", position: { x: 0, y: 0 }, data: { author: "A", text: "t" } },
    ]);
    const out = load(b);
    expect(out.nodes.map((n) => [n.id, n.zIndex])).toEqual([["outer", -100], ["kid", -99], ["c", 1000]]);
  });

  it("strips fresh from stored memo data", () => {
    const out = load(board([{ id: "m", type: "memo", position: { x: 0, y: 0 }, data: { text: "", author: "A", fresh: true } }]));
    expect(out.nodes[0].data).toEqual({ text: "", author: "A" });
  });

  it("keeps a memo's color and drops unknown ones", () => {
    const out = load(board([
      { id: "p", type: "memo", position: { x: 0, y: 0 }, data: { text: "", author: "A", color: "purple" } },
      { id: "x", type: "memo", position: { x: 0, y: 0 }, data: { text: "", author: "A", color: "neon" } },
    ]));
    expect(out.nodes.map((n) => n.data)).toEqual([{ text: "", author: "A", color: "purple" }, { text: "", author: "A" }]);
    const back = reload(out.nodes, []);
    expect(back.nodes[0].data).toEqual({ text: "", author: "A", color: "purple" });
    for (const color of MEMO_COLORS) {
      const one = load(board([{ id: "c", type: "memo", position: { x: 0, y: 0 }, data: { text: "", author: "A", color } }]));
      expect((one.nodes[0].data as { color?: string }).color ?? "blue").toBe(color);
    }
  });

  it("keeps custom #RRGGBB colors on notes, text and pen strokes through a save", () => {
    const nodes = [
      { id: "n", type: "memo", position: { x: 0, y: 0 }, data: { text: "", author: "A", color: "#12AB34" } },
      { id: "t", type: "memo", position: { x: 0, y: 0 }, data: { text: "t", author: "A", look: "text", ink: "#FF00AA" } },
      { id: "p", type: "ink", position: { x: 0, y: 0 }, data: { points: [0, 0, 1, 1], vw: 1, vh: 1, ink: "#0000FF" } },
    ] as BoardNode[];
    const back = reload(nodes, []);
    expect(back.nodes.map((n) => (n.data as { color?: string; ink?: string }).color ?? (n.data as { ink?: string }).ink)).toEqual(["#12AB34", "#FF00AA", "#0000FF"]);
  });

  it("keeps a shape's form and fill and the text marks of notes, text and shapes", () => {
    const nodes = [
      { id: "s", type: "memo", position: { x: 0, y: 0 }, data: { text: "s", author: "A", look: "shape", form: "bubble", fill: "solid", bold: true, align: "left", font: "serif", size: "large" } },
      { id: "n", type: "memo", position: { x: 0, y: 0 }, data: { text: "n", author: "A", italic: true, under: true, size: "xlarge" } },
      { id: "t", type: "memo", position: { x: 0, y: 0 }, data: { text: "t", author: "A", look: "text", font: "hand", form: "star" } },
    ] as BoardNode[];
    const back = reload(nodes, []);
    expect(back.nodes[0].data).toEqual({ text: "s", author: "A", look: "shape", form: "bubble", fill: "solid", bold: true, align: "left", font: "serif", size: "large" });
    expect(back.nodes[1].data).toEqual({ text: "n", author: "A", italic: true, under: true, size: "xlarge" });
    // A text has no form.
    expect(back.nodes[2].data).toEqual({ text: "t", author: "A", look: "text", font: "hand" });
  });

  it("keeps a lock, and a card's flip and black and white", () => {
    const nodes = [
      { id: "n", type: "memo", position: { x: 0, y: 0 }, draggable: false, deletable: false, data: { text: "n", author: "A" } },
    ] as BoardNode[];
    const back = reload(nodes, []);
    expect(back.nodes[0]).toMatchObject({ draggable: false, deletable: false });
    const once = load(board([{ id: "m", type: "media", file: "a.png", tw: 100, ar: 1, flip: true, gray: true, position: { x: 0, y: 0 } }]));
    expect(once.nodes[0].data).toMatchObject({ flip: true, gray: true });
  });

  it("keeps text, shape and pen styles, dropping defaults and unknown values", () => {
    const nodes: BoardNode[] = [
      { id: "t", type: "memo", position: { x: 0, y: 0 }, data: { text: "t", author: "A", look: "text" } },
      { id: "s", type: "memo", position: { x: 0, y: 0 }, data: { text: "s", author: "A", look: "shape" } },
      { id: "i", type: "ink", position: { x: 0, y: 0 }, data: { points: [0, 0, 5, 5], vw: 5, vh: 5 } },
    ];
    let styled = setStyle(nodes, "t", { ink: "red", size: "large" });
    styled = setStyle(styled, "s", { ink: "green", width: "thick" });
    styled = setStyle(styled, "i", { ink: "blue", width: "thin" });
    const back = reload(styled, []);
    expect(back.nodes.map((n) => n.data)).toEqual([
      { text: "t", author: "A", look: "text", ink: "red", size: "large" },
      { text: "s", author: "A", look: "shape", ink: "green", width: "thick" },
      { points: [0, 0, 5, 5], vw: 5, vh: 5, ink: "blue", width: "thin" },
    ]);
    // Back to the defaults: nothing extra is stored.
    const plain = setStyle(setStyle(styled, "t", { ink: "white", size: "medium" }), "i", { ink: "white", width: "medium" });
    expect(plain[0].data).toEqual({ text: "t", author: "A", look: "text" });
    expect(plain[2].data).toEqual({ points: [0, 0, 5, 5], vw: 5, vh: 5 });
    const odd = load(board([{ id: "x", type: "ink", position: { x: 0, y: 0 }, data: { points: [0, 0, 1, 1], vw: 1, vh: 1, ink: "pink", width: 9 } }]));
    expect(odd.nodes[0].data).toEqual({ points: [0, 0, 1, 1], vw: 1, vh: 1 });
  });

  it("treats a missing board.json as an empty board", () => {
    const out = load(null, ["a.jpg"]);
    expect(out.broken).toBe(false);
    expect(out.nodes).toEqual([]);
    expect(out.inbox.map((i) => i.file)).toEqual(["a.jpg"]);
  });

  it.each([["{not json"], [{ version: 2, nodes: [] }], [{ version: 1, nodes: {} }], [42]])("broken board %#", (b) => {
    const out = load(b, ["board.json", "c.png", "a.jpg", "b.mov", "a.jpg.md", ".DS_Store"], {
      "a.jpg.md": '---\nverdict: "like"\nreason: "kept"\n---\nnote',
    });
    expect(out.broken).toBe(true);
    expect(out.edges).toEqual([]);
    expect(out.inbox).toEqual([]);
    expect(out.nodes.map((n) => [(n.data as MediaData).file, n.position])).toEqual([
      ["a.jpg", { x: 0, y: 0 }],
      ["b.mov", { x: 320, y: 0 }],
      ["c.png", { x: 640, y: 0 }],
    ]);
    expect(out.nodes[0].data).toMatchObject({ verdict: "like", reason: "kept", note: "note", kind: "Image" });
    expect((out.nodes[1].data as MediaData).kind).toBe("Video");
    expect(new Set(out.nodes.map((n) => n.id)).size).toBe(3);
    expect(out.known.get("a.jpg.md")).toContain("kept");
  });

  it("wraps the broken grid at four columns", () => {
    const out = load("{", ["1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"]);
    expect(out.nodes[4].position).toEqual({ x: 0, y: 300 });
  });

  it("parses board.json given as text", () => {
    const out = load(JSON.stringify(board([{ id: "m", type: "memo", position: { x: 3, y: 4 }, data: { text: "t", author: "A" } }])));
    expect(out.broken).toBe(false);
    expect(out.nodes[0]).toMatchObject({ id: "m", position: { x: 3, y: 4 } });
  });

  it("keeps the BoardFile shape", () => {
    const { board: b } = toFiles(demoNodes, demoEdges);
    const typed: BoardFile = b;
    expect(typed.edges).toEqual([{ id: "vid-memo", source: "vid", target: "memo", sourceHandle: "r", targetHandle: "l" }]);
    expect(typed.nodes.find((n) => n.id === "link")).toMatchObject({ file: "Golden Hour, post 1.md", thumb: "Golden Hour, post 1.jpg" });
  });
});

describe("hand-written YAML the app cannot apply", () => {
  const node = (file = "a.jpg") => ({ id: "a", type: "media", position: { x: 0, y: 0 }, file, tw: 1, ar: 1, meta: "", facts: [] });
  const load = (raw: string) =>
    fromFiles({ board: { version: 1, nodes: [node()], edges: [] }, md: new Map([["a.jpg.md", raw]]), files: new Set(["a.jpg", "a.jpg.md"]), fileUrl: (f) => f });
  /** The md the app writes after the user changes the card's verdict to `v`. */
  const afterVerdict = (raw: string, v: "like" | "dislike" = "like") => {
    const out = load(raw);
    return toFiles(updateData<MediaData>(out.nodes, "a", { verdict: v }), []).md.get("a.jpg.md")!;
  };
  const frontLines = (text: string) => text.split("---\n")[1].split("\n").filter((l) => l !== "");

  it("does not read an indented known key as a top-level one", () => {
    const raw = "---\norigin:\n  source: nested\n  reason: nested too\nverdict: dislike\n---\n";
    const d = load(raw).nodes[0].data as MediaData;
    expect(d.source).toBeUndefined();
    expect(d.reason).toBeUndefined();
    expect(d.verdict).toBe("dislike");
    const text = afterVerdict(raw);
    expect(text).toContain("origin:\n  source: nested\n  reason: nested too\n");
    expect(frontLines(text).filter((l) => l.startsWith("source") || l.startsWith("reason"))).toEqual([]);
  });

  it.each([
    ["|", "reason: |\n  Fast cut,\n\n  then a hold.\n", "Fast cut,\n\nthen a hold."],
    [">", "reason: >-\n  folded\n  text\n", "folded text"],
    ["continuation", "source:\n  url: https://x.y\n  by: someone\n", undefined],
    ["sequence", "reason:\n- one\n- two\n", undefined],
  ])("keeps a %s block verbatim on a verdict change", (_, block, value) => {
    const raw = `---\nkind: Image\n${block}verdict: dislike\n---\nnotes\n`;
    const d = load(raw).nodes[0].data as MediaData;
    // Block scalars are read; other multi-line entries are not applied.
    expect(d.reason).toBe(value);
    expect(d.source).toBeUndefined();
    const text = afterVerdict(raw);
    expect(text).toContain(block);
    expect(text.endsWith("---\nnotes\n")).toBe(true);
    // One line per key: the block is not doubled by an app-written copy.
    const keys = frontLines(text).filter((l) => /^[a-z]+:/.test(l)).map((l) => l.split(":")[0]);
    expect(keys.sort()).toEqual(["kind", block.split(":")[0], "verdict"].sort());
    // And the rewrite reads back the same way.
    const again = load(text).nodes[0].data as MediaData;
    expect(again).toMatchObject({ verdict: "like" });
    expect(again.reason).toBe(value);
  });

  it("reads a literal block's line breaks", () => {
    const d = load("---\nreason: |\n  First line.\n  Second line.\n---\n").nodes[0].data as MediaData;
    expect(d.reason).toBe("First line.\nSecond line.");
  });

  it("folds a folded block: single breaks become spaces, a blank line a newline", () => {
    const d = load("---\nreason: >\n  one\n  two\n\n  three\nsource: |-\n    deep\n      more\n---\n").nodes[0].data as MediaData;
    expect(d.reason).toBe("one two\nthree");
    expect(d.source).toBe("deep\n  more");
  });

  it("writes a read block back byte for byte when only the verdict changes", () => {
    const block = "reason: |\n  Fast cut,\n  then a hold.\n";
    const raw = `---\n${block}rating: 4\n---\n`;
    const text = afterVerdict(raw);
    expect(text).toBe(`---\nkind: "Image"\nverdict: "like"\n${block}rating: 4\n---\n`);
    expect(load(text).nodes[0].data).toMatchObject({ verdict: "like", reason: "Fast cut,\nthen a hold." });
  });

  it("clearing a read block's value drops the block", () => {
    const out = load("---\nreason: |\n  old\nrating: 4\n---\n");
    const text = toFiles(updateData<MediaData>(out.nodes, "a", { reason: undefined }), []).md.get("a.jpg.md")!;
    expect(text).toBe('---\nkind: "Image"\nrating: 4\n---\n');
  });

  it.each([
    ["an indentation indicator", "reason: |2\n   x\n"],
    ["a comment on the header", "reason: | # c\n  x\n"],
    ["a less indented line", "reason: |\n    a\n  b\n"],
    ["tab indentation", "reason: |\n\ta\n"],
  ])("keeps a block with %s verbatim and unapplied", (_, block) => {
    const raw = `---\n${block}tags: x\n---\n`;
    expect((load(raw).nodes[0].data as MediaData).reason).toBeUndefined();
    expect(afterVerdict(raw)).toContain(block);
  });

  it("counts a card whose reason is a block as having one", () => {
    const out = load("---\nreason: |\n  Why\n  it works\n---\n");
    expect((out.nodes[0].data as MediaData).reason).toBe("Why\nit works");
  });

  it("an app edit of a key held verbatim replaces the block instead of doubling the key", () => {
    const raw = "---\nreason: |\n  old\n  text\nrating: 4\n---\n";
    const out = load(raw);
    const text = toFiles(updateData<MediaData>(out.nodes, "a", { reason: "new" }), []).md.get("a.jpg.md")!;
    expect(text).toBe('---\nkind: "Image"\nreason: "new"\nrating: 4\n---\n');
  });

  it.each(["verdict: Like", 'verdict: "like" # ok', "kind: Gif", "reason: fast # cut", "reason: [a, b]", "verdict:"])(
    "keeps the rejected line %j on rewrite",
    (line) => {
      const raw = `---\n${line}\ntags: x\n---\n`;
      const out = load(raw);
      // Something else on the card changes, so the md is rewritten.
      const text = toFiles(updateData<MediaData>(out.nodes, "a", { source: "s" }), []).md.get("a.jpg.md")!;
      expect(frontLines(text)).toContain(line);
      expect(frontLines(text)).toContain("tags: x");
      const key = line.split(":")[0];
      expect(frontLines(text).filter((l) => l.startsWith(`${key}:`))).toEqual([line]);
    },
  );

  it("a user verdict replaces a rejected verdict line", () => {
    const text = afterVerdict("---\nverdict: Like\n---\n", "dislike");
    expect(frontLines(text).filter((l) => l.startsWith("verdict"))).toEqual(['verdict: "dislike"']);
  });

  it("reads frontmatter after a BOM and with trailing spaces on the delimiters", () => {
    expect(parseMd("\uFEFF---\nverdict: like\n---\nb")).toEqual({ front: { verdict: "like" }, body: "b" });
    expect(parseMd("--- \nverdict: like\n---\t\nb")).toEqual({ front: { verdict: "like" }, body: "b" });
    expect(parseMd("---  \r\nverdict: like\r\n--- \r\nb")).toEqual({ front: { verdict: "like" }, body: "b" });
    // An untouched card still writes its md back byte for byte, BOM included.
    const raw = "\uFEFF--- \nverdict: like\n---\nnotes";
    expect(toFiles(load(raw).nodes, []).md.get("a.jpg.md")).toBe(raw);
  });
});

describe("inbox items", () => {
  it("use the M2 inbox shape: 96 wide, 4:3 tall", () => {
    const out = fromFiles({ board: null, md: new Map(), files: new Set(["new.jpg"]), fileUrl: (f) => f });
    expect(out.inbox[0]).toMatchObject({ tw: 96, ar: 4 / 3 });
  });

  it("are board items with a kind", () => {
    const out = fromFiles({ board: null, md: new Map(), files: new Set(["new.jpg", "c.mov", "idea.md"]), fileUrl: (f) => f });
    expect(out.inbox.map((i) => [i.file, i.from, i.kind])).toEqual([
      ["c.mov", "board", "Video"],
      ["idea.md", "board", "Link"],
      ["new.jpg", "board", "Image"],
    ]);
  });
});

describe("multi-line values are written as YAML blocks", () => {
  const md =
    '---\nkind: "Image"\nverdict: "dislike"\nreason: |\n  Too static for an opener.\n  The light is nice though.\ntags: [glass, cold]\nseen_in:\n  source: "a client deck"\n---\nClaude: keep for the outro, not the opener.\n';

  it("an untouched block is written back byte for byte", () => {
    const { front, body } = parseMd(md);
    expect(stringifyMd(front, body)).toBe(md);
  });

  it("a changed reason stays a |- block and nothing else moves", () => {
    const { front, body } = parseMd(md);
    const reason = "Too busy for an opener.\nThe light is nice though.";
    const out = stringifyMd({ ...front, reason }, body);
    expect(out).toContain("reason: |-\n  Too busy for an opener.\n  The light is nice though.\n");
    expect(out.match(/^reason:/gm)).toHaveLength(1);
    expect(out).toContain("tags: [glass, cold]\nseen_in:\n  source: \"a client deck\"\n");
    const back = parseMd(out);
    expect(back.front.reason).toBe(reason);
    expect(back.body).toBe(body);
  });

  it("a one-line reason is still a JSON line", () => {
    expect(stringifyMd({ reason: "short" }, "")).toBe('---\nreason: "short"\n---\n');
  });

  it("a new multi-line source is a block, empty lines stay empty", () => {
    const source = "a\n\nb";
    const out = stringifyMd({ source }, "");
    expect(out).toBe("---\nsource: |-\n  a\n\n  b\n---\n");
    expect(parseMd(out).front.source).toBe(source);
  });

  it("falls back to JSON when a block cannot hold the value exactly", () => {
    for (const reason of [" indented\nsecond", "first\ntrailing ", "first\n\tx\n  "]) {
      const out = stringifyMd({ reason }, "");
      expect(out).toBe(`---\nreason: ${JSON.stringify(reason)}\n---\n`);
      expect(parseMd(out).front.reason).toBe(reason);
    }
  });
});

describe("Quick Look previews and AI kind", () => {
  const load = (files: string[], thumbs?: string[]) =>
    fromFiles({
      board: "broken", md: new Map(), files: new Set(files), thumbs: thumbs ? new Set(thumbs) : undefined,
      fileUrl: (f) => `asset://${f}`,
    }).nodes.filter((n) => n.type === "media").map((n) => (n as { data: MediaData }).data);

  it("shows .thumbs/<file>.png for video, PSD and AI when it exists, else an empty src", () => {
    const d = load(["clip.mov", "a.psd", "logo.ai", "pic.jpg"], ["clip.mov.png", "logo.ai.png"]);
    const by = (f: string) => d.find((x) => x.file === f)!;
    const [v, p, a, i] = [by("clip.mov"), by("a.psd"), by("logo.ai"), by("pic.jpg")];
    expect(v.src).toBe("asset://.thumbs/clip.mov.png");
    expect(p.src).toBe("");
    expect(a).toMatchObject({ kind: "AI", src: "asset://.thumbs/logo.ai.png" });
    expect(i.src).toBe("asset://pic.jpg");
  });
  it("without thumbs a video has no src", () => {
    expect(load(["clip.mov"])[0].src).toBe("");
  });
  it("a .md stays a Link", () => {
    expect(load(["note.md"])[0].kind).toBe("Link");
  });
});

describe("play / video are never saved", () => {
  it("a .mp4 Video card gets play from fileUrl; a jpg-backed Video does not", () => {
    const back = reload([media("a", { kind: "Video", file: "a.mp4" }), media("b", { kind: "Video", file: "b.jpg" })], [], { "a.mp4": "asset://orig-a" });
    const d = (id: string) => (back.nodes.find((n) => n.id === id) as { data: MediaData }).data;
    expect(d("a").play).toBe("asset://orig-a");
    expect(d("b").play).toBeUndefined();
  });
  it("toFiles output is unchanged by play and video", () => {
    const plain = media("a", { kind: "Video", file: "a.mp4" });
    const rich = media("a", { kind: "Video", file: "a.mp4", play: "x://y", video: { frames: 1, fps: 30, duration: 1, variable: false } });
    expect(toFiles([rich], [])).toEqual(toFiles([plain], []));
  });
});

describe("memo looks and pen strokes", () => {
  it("keep their look and points through a save", () => {
    const nodes: BoardNode[] = [
      { id: "memo-1", type: "memo", position: { x: 0, y: 0 }, width: 240, height: 48, data: { text: "Hi", author: "A", look: "text" } },
      { id: "memo-2", type: "memo", position: { x: 0, y: 90 }, width: 96, height: 96, data: { text: "🔥", author: "A", look: "emoji" } },
      { id: "ink-1", type: "ink", position: { x: 5, y: 6 }, width: 10, height: 4, data: { points: [0, 0, 5, 4, 10, 0], vw: 10, vh: 4 } },
    ];
    const { board } = toFiles(nodes, []);
    const back = fromFiles({ board: JSON.parse(JSON.stringify(board)), md: new Map(), files: new Set(), fileUrl: (f) => f });
    const byId = new Map(back.nodes.map((n) => [n.id, n]));
    expect(byId.get("memo-1")?.data).toEqual({ text: "Hi", author: "A", look: "text" });
    expect(byId.get("memo-2")?.data).toEqual({ text: "🔥", author: "A", look: "emoji" });
    expect(byId.get("ink-1")?.data).toEqual({ points: [0, 0, 5, 4, 10, 0], vw: 10, vh: 4 });
  });

  it("drops a stroke with broken points", () => {
    const board = { version: 1, nodes: [{ id: "ink-1", type: "ink", position: { x: 0, y: 0 }, data: { points: [1, 2, 3], vw: 1, vh: 1 } }], edges: [] } as unknown as BoardFile;
    expect(fromFiles({ board, md: new Map(), files: new Set(), fileUrl: (f) => f }).nodes).toHaveLength(0);
  });
});

describe("threads", () => {
  const load = (data: object) => fromFiles({ board: { version: 1, nodes: [{ id: "t", position: { x: 0, y: 0 }, type: "comment", data }], edges: [] }, md: new Map(), files: new Set(), fileUrl: (f) => f });
  const round = (data: object) => {
    const { nodes, edges } = load(data);
    return JSON.stringify((toFiles(nodes, edges).board.nodes[0] as { data: object }).data);
  };
  const r = { id: "r-1", author: "Claude", text: "답", at: "2026-12-13T10:00:00.000Z" };

  it("a comment from 1.0.0 is a thread of one message and saves as it was", () => {
    expect(round({ author: "Aylyn", text: "why?" })).toBe('{"author":"Aylyn","text":"why?"}');
  });
  it("replies, the time and the resolved state are kept", () => {
    const data = { author: "Aylyn", text: "why?", at: r.at, replies: [r], resolved: true };
    expect(round(data)).toBe(JSON.stringify(data));
  });
  it("a broken reply is left out, not the thread", () => {
    expect(round({ author: "Aylyn", text: "why?", at: 5, replies: [{ id: 1 }, r, r, "x"], resolved: "yes" })).toBe(JSON.stringify({ author: "Aylyn", text: "why?", replies: [r] }));
    expect(round({ author: "Aylyn", text: "why?", replies: "none" })).toBe('{"author":"Aylyn","text":"why?"}');
  });
});

describe("a page card", () => {
  const board = { version: 1, nodes: [{ id: "page-1", position: { x: 5, y: 6 }, type: "page", data: { page: "wiki/a/한글.md" } }, { id: "memo-1", position: { x: 0, y: 0 }, type: "memo", data: { text: "t", author: "You" } }], edges: [{ id: "e1", source: "memo-1", target: "page-1", sourceHandle: null, targetHandle: null }] };
  it("loads and saves as it was, arrow included", () => {
    const { nodes, edges } = fromFiles({ board, md: new Map(), files: new Set(), fileUrl: () => "" });
    expect(nodes.map((n) => n.type)).toEqual(["page", "memo"]);
    expect(toFiles(nodes, edges).board).toEqual(board);
  });
  it("that names no page of the wiki is not shown, and left to the merge", () => {
    for (const page of [undefined, "rules/r.md", "../x.md", "wiki/a.txt"]) {
      const b = { ...board, nodes: [{ ...board.nodes[0], data: { page } }], edges: [] };
      expect(fromFiles({ board: b, md: new Map(), files: new Set(), fileUrl: () => "" }).nodes).toEqual([]);
    }
  });
});
