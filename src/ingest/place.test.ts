import { expect, test } from "vitest";
import type { Node } from "@xyflow/react";
import type { BoardNode, MediaData } from "../board/types";
import { toFiles } from "../store/format";
import type { Edge } from "@xyflow/react";
import { copyingIds, dropCopying, dropEdgesOf, fillCopied, fitAspect, placeCopying, placeIncoming, stepAside, withPreview, type Incoming } from "./place";

const opts = { fileUrl: (f: string) => `asset://${f}`, taken: new Set<string>(), now: new Date(2026, 11, 9, 12) };
const file = (f: string, kind: MediaData["kind"] = "Image", extra: Partial<Incoming> = {}): Incoming =>
  ({ type: "file", imported: { file: f, size: 10 }, kind, ...extra }) as Incoming;
const media = (n: BoardNode) => n as Node<MediaData, "media">;

test("file card centred on the drop point, md values set", () => {
  const out = placeIncoming([], [file("a.png")], { x: 100, y: 100 }, opts);
  const n = media(out[0]);
  expect(n.type).toBe("media");
  expect(n.data.file).toBe("a.png");
  expect(n.data.name).toBe("a.png");
  expect(n.data.added).toBe("2026-12-09");
  expect(n.data.verdict).toBeNull();
  expect(n.data.bytes).toBe(10);
  expect(n.data.src).toBe("asset://a.png");
  expect(n.selected).toBe(true);
  expect(n.position.x + n.data.tw / 2).toBeCloseTo(100);
  expect(n.position.y + (n.data.tw * n.data.ar) / 2).toBeCloseTo(100);
});

test("three items step 24px right and down", () => {
  const out = placeIncoming([], [file("a.png"), file("b.png"), file("c.png")], { x: 100, y: 100 }, opts);
  expect(out[1].position).toEqual({ x: out[0].position.x + 24, y: out[0].position.y + 24 });
  expect(out[2].position).toEqual({ x: out[0].position.x + 48, y: out[0].position.y + 48 });
  expect(new Set(out.map((n) => n.id)).size).toBe(3);
});

test("link card: file is the link md name, source is the url", () => {
  const out = placeIncoming([], [{ type: "link", url: "https://example.com/" }], { x: 0, y: 0 }, opts);
  const n = media(out[0]);
  expect(n.data.kind).toBe("Link");
  expect(n.data.file).toBe("example.com.md");
  expect(n.data.name).toBe("example.com");
  expect(n.data.source).toBe("https://example.com/");
  expect(n.data.src).toBe("");
  const again = placeIncoming([], [{ type: "link", url: "https://example.com/" }], { x: 0, y: 0 }, { ...opts, taken: new Set(["example.com.md"]) });
  expect(media(again[0]).data.file).toBe("example.com-2.md");
});

test("two links to the same page get distinct md names", () => {
  const u: Incoming = { type: "link", url: "https://example.com/" };
  const out = placeIncoming([], [u, u], { x: 0, y: 0 }, opts);
  expect(media(out[0]).data.file).not.toBe(media(out[1]).data.file);
});

test("a link placed again before its md is saved gets a new md name", () => {
  const u: Incoming = { type: "link", url: "https://example.com/" };
  const first = placeIncoming([], [u], { x: 0, y: 0 }, opts);
  const second = placeIncoming(first, [u], { x: 0, y: 0 }, opts);
  expect(media(second[0]).data.file).toBe("example.com.md");
  expect(media(second[1]).data.file).toBe("example.com-2.md");
});

test("text becomes a text box with that text", () => {
  const out = placeIncoming([], [{ type: "text", text: "hello" }], { x: 0, y: 0 }, opts);
  expect(out[0].type).toBe("memo");
  expect((out[0].data as { text: string }).text).toBe("hello");
  expect((out[0].data as { look?: string }).look).toBe("text");
  expect((out[0].data as { fresh?: true }).fresh).toBeUndefined();
});

test("a pasted text box is as big as its words need", () => {
  const size = (text: string) => {
    const [n] = placeIncoming([], [{ type: "text", text }], { x: 100, y: 100 }, opts);
    expect([n.position.x + n.width! / 2, n.position.y + n.height! / 2]).toEqual([100, 100]);
    return [n.width!, n.height!];
  };
  const [w, h] = size("hi");
  expect(size("hi\nhi\nhi")).toEqual([w, h + 52]);
  expect(size("a long line of words ".repeat(20))[0]).toBe(480);
  expect(size("a long line of words ".repeat(20))[1]).toBeGreaterThan(h + 200);
});

test("dropped inside a frame joins it", () => {
  const frame: BoardNode = { id: "frame-1", type: "frame", position: { x: 0, y: 0 }, width: 600, height: 600, data: { title: "F" } };
  const out = placeIncoming([frame], [file("a.png")], { x: 300, y: 300 }, opts);
  expect(out.find((n) => n.type === "media")?.parentId).toBe("frame-1");
});

test("old selection is cleared", () => {
  const old: BoardNode = { id: "memo-1", type: "memo", position: { x: 0, y: 0 }, selected: true, data: { text: "", author: "A" } };
  const out = placeIncoming([old], [file("a.png")], { x: 500, y: 500 }, opts);
  expect(out.find((n) => n.id === "memo-1")?.selected).toBe(false);
  expect(out.filter((n) => n.selected)).toHaveLength(1);
});

test("a placed video card has the placeholder src", () => {
  const out = placeIncoming([], [file("c.mov", "Video")], { x: 0, y: 0 }, opts);
  expect(media(out[0]).data.src).toBe("");
});

test("a placed video file gets play from fileUrl; other kinds do not", () => {
  const out = placeIncoming([], [file("c.mov", "Video"), file("a.png")], { x: 0, y: 0 }, opts);
  expect(media(out[0]).data.play).toBe(opts.fileUrl("c.mov"));
  expect(media(out[1]).data.play).toBeUndefined();
});

test("browser image drag keeps its source url", () => {
  const out = placeIncoming([], [file("a.png", "Image", { source: "https://x.com/a.png" })], { x: 0, y: 0 }, opts);
  expect(media(out[0]).data.source).toBe("https://x.com/a.png");
});

test("withPreview sets src on the matching card, same array when none match", () => {
  const nodes = placeIncoming([], [file("c.mov", "Video")], { x: 0, y: 0 }, opts);
  const out = withPreview(nodes, "c.mov", "asset://.thumbs/c.mov.png");
  expect(media(out[0]).data.src).toBe("asset://.thumbs/c.mov.png");
  expect(withPreview(nodes, "zzz", "x")).toBe(nodes);
});

test("a link already in the board keeps its md name", () => {
  const out = placeIncoming([], [{ type: "link", url: "https://x.com/p", file: "x.com-p.md" }], { x: 0, y: 0 }, { ...opts, taken: new Set(["x.com-p.md"]) });
  expect(media(out[0]).data).toMatchObject({ kind: "Link", file: "x.com-p.md", name: "x.com-p", source: "https://x.com/p" });
});

test("an md read with the item is kept as written: body, other keys, its own added", () => {
  const md = '---\nsource: "https://x.com/p"\nadded: "2026-12-01"\nkind: "Link"\nfrom: shortcut\n---\nSaved on the phone.\n';
  const out = placeIncoming([], [{ type: "link", url: "https://x.com/p", file: "x.com-p.md", mdText: md }], { x: 0, y: 0 }, opts);
  const d = media(out[0]).data;
  expect(d).toMatchObject({ added: "2026-12-01", note: "Saved on the phone.\n", mdText: md });
  expect(toFiles(out, []).md.get("x.com-p.md")).toBe(md);

  const fileMd = '---\nkind: "Image"\nadded: "2026-12-02"\nverdict: "like"\ntags: [a]\n---\nfrom the phone\n';
  const f = placeIncoming([], [file("a.png", "Image", { mdText: fileMd })], { x: 0, y: 0 }, opts);
  expect(media(f[0]).data).toMatchObject({ added: "2026-12-02", verdict: "like" });
  expect(toFiles(f, []).md.get("a.png.md")).toBe(fileMd);
});

test("file cards wait to take their media's aspect; links do not", () => {
  const out = placeIncoming([], [file("a.png"), file("c.mov", "Video"), { type: "link", url: "https://example.com/" }], { x: 0, y: 0 }, opts);
  expect(out.map((n) => (n.data as MediaData).fit)).toEqual([true, true, undefined]);
});

test("fitAspect: source aspect, same width and centre, once", () => {
  const n = media(placeIncoming([], [file("v.mov", "Video")], { x: 100, y: 100 }, opts)[0]);
  const out = media(fitAspect(n, 1080, 1920));
  expect(out.data.tw).toBe(158);
  expect(out.data.ar).toBeCloseTo(1920 / 1080);
  expect(out.data.fit).toBeUndefined();
  const h = Math.round(out.data.tw * out.data.ar);
  expect(out.position.x + out.data.tw / 2).toBeCloseTo(100);
  expect(out.position.y + h / 2).toBeCloseTo(100, 0);
  // Done once: a second load changes nothing.
  expect(fitAspect(out, 1600, 1000)).toBe(out);
});

test("a page card that grows steps aside for a card it did not touch, and stays on one it was put on", () => {
  const link = (id: string, x: number, y: number, extra: Partial<MediaData> = {}): BoardNode => ({ id, type: "media", position: { x, y }, data: { kind: "Link", name: id, file: `${id}.md`, src: "", tw: 280, ar: 0.75, verdict: null, ...extra } });
  const a = link("a", 0, 0, { fit: true });
  const grown = fitAspect(a, 100, 135);
  expect(media(grown).data.tw).toBe(320);
  const free = [a, link("b", 900, 0)];
  expect(stepAside(free, a, grown)).toBe(grown);
  const near = [a, link("b", 0, 260)];
  const moved = stepAside(near, a, grown);
  const clear = moved.position.x + 320 <= 0 || moved.position.x >= 280 || moved.position.y + 432 <= 260 || moved.position.y >= 470;
  expect(clear).toBe(true);
  const on = [a, link("b", 40, 30)];
  expect(stepAside(on, a, grown)).toBe(grown);
});

test("fitAspect leaves cards without the flag alone (loaded, demo, resized)", () => {
  const card: BoardNode = { id: "m", type: "media", position: { x: 5, y: 5 }, data: { kind: "Image", name: "a", file: "a.png", src: "", tw: 120, ar: 0.5, verdict: null } };
  expect(fitAspect(card, 1600, 1000)).toBe(card);
  expect(fitAspect({ ...card, data: { ...card.data, fit: true } } as BoardNode, 0, 0).position).toEqual({ x: 5, y: 5 });
});

test("a fitted card saves its new aspect, never the flag", () => {
  const [n] = placeIncoming([], [file("a.png")], { x: 0, y: 0 }, opts);
  const json = JSON.stringify(toFiles([fitAspect(n, 1600, 1000)], []).board);
  expect(json).toContain('"ar":0.625');
  expect(json).not.toContain("fit");
});

const T = (name: string, kind: MediaData["kind"], token: string) => ({ name, kind, token });

test("placeCopying: grey cards stepped 24px, all selected, none has a file", () => {
  const out = placeCopying([], [T("a.mov", "Video", "t1"), T("b.png", "Image", "t2")], { x: 100, y: 100 });
  const [a, b] = out.map(media);
  expect(b.position).toEqual({ x: a.position.x + 24, y: a.position.y + 24 });
  expect(out.every((n) => n.selected)).toBe(true);
  expect(a.data).toMatchObject({ copying: "t1", src: "", file: "", fit: true, name: "a.mov", kind: "Video" });
  expect(a.position.x + a.data.tw / 2).toBeCloseTo(100);
});

test("fillCopied: card becomes normal, file may be renamed, video gets play", () => {
  const nodes = placeCopying([], [T("x.mov", "Video", "t1")], { x: 0, y: 0 });
  const out = fillCopied(nodes, "t1", { file: "x 2.mov", size: 99 }, (f) => `asset://${f}`, new Date(2026, 11, 9, 12));
  const d = media(out[0]).data;
  expect(d.copying).toBeUndefined();
  expect(d).toMatchObject({ file: "x 2.mov", name: "x 2.mov", bytes: 99, added: "2026-12-09", src: "", play: "asset://x 2.mov", fit: true });
  const img = placeCopying([], [T("p.png", "Image", "t2")], { x: 0, y: 0 });
  expect(media(fillCopied(img, "t2", { file: "p.png", size: 1 }, (f) => `asset://${f}`)[0]).data.src).toBe("asset://p.png");
});

test("fillCopied / dropCopying on a removed card change nothing", () => {
  const nodes = placeCopying([], [T("x.mov", "Video", "t1")], { x: 0, y: 0 });
  expect(fillCopied(nodes, "gone", { file: "x.mov", size: 1 }, (f) => f)).toBe(nodes);
  expect(dropCopying(nodes, "gone")).toBe(nodes);
  expect(dropCopying(nodes, "t1")).toEqual([]);
});

test("a late copy never touches a later card that reused the id", () => {
  const first = placeCopying([], [T("a.mov", "Video", "old")], { x: 0, y: 0 });
  const second = placeCopying([], [T("b.png", "Image", "new")], { x: 0, y: 0 }); // first was removed: same media-1
  expect(second[0].id).toBe(first[0].id);
  expect(fillCopied(second, "old", { file: "a.mov", size: 1 }, (f) => f)).toBe(second);
  expect(dropCopying(second, "old")).toBe(second);
  expect(media(second[0]).data).toMatchObject({ copying: "new", name: "b.png" });
});

test("fitAspect: long side 280, portrait and landscape, centre kept", () => {
  const first = media(placeIncoming([], [file("v.mov", "Video")], { x: 100, y: 100 }, opts)[0]);
  expect(first.data.tw).toBe(280);
  expect(Math.round(first.data.tw * first.data.ar)).toBe(210);
  const portrait = media(fitAspect(first, 1080, 1920));
  expect(portrait.data).toMatchObject({ tw: 158, ar: 1920 / 1080 });
  const landscape = media(fitAspect(first, 1920, 1080));
  expect(landscape.data.tw).toBe(280);
  for (const out of [portrait, landscape]) {
    expect(out.position.x + out.data.tw / 2).toBeCloseTo(100, 0);
    expect(out.position.y + Math.round(out.data.tw * out.data.ar) / 2).toBeCloseTo(100, 0);
  }
});

test("a failed copy takes the edges touching its card with it, so a reused id gets no stale edge", () => {
  const nodes = placeCopying([], [T("x.mov", "Video", "t1"), T("y.mov", "Video", "t2")], { x: 0, y: 0 });
  const [a, b] = nodes.map((n) => n.id);
  const edges = [{ id: "e1", source: a, target: b }, { id: "e2", source: b, target: "other" }, { id: "e3", source: "p", target: "q" }] as Edge[];
  const ids = copyingIds(nodes, "t1");
  expect([...ids]).toEqual([a]);
  expect(dropEdgesOf(edges, ids).map((e) => e.id)).toEqual(["e2", "e3"]);
  expect(dropEdgesOf(edges, copyingIds(nodes, "none"))).toBe(edges);
  // After the drop, a new card reuses the id and meets no old edge.
  const after = dropEdgesOf(edges, ids);
  const next = placeCopying(dropCopying(nodes, "t1"), [T("z.mov", "Video", "t3")], { x: 0, y: 0 });
  expect(next.some((n) => n.id === a)).toBe(true);
  expect(after.some((e) => e.source === a || e.target === a)).toBe(false);
});

test("freeSpot keeps a clear spot and moves off a card it would cover", async () => {
  const { freeSpot } = await import("./place");
  const card = { id: "a", type: "memo", position: { x: 0, y: 0 }, width: 200, height: 200, data: { text: "", author: "A" } } as BoardNode;
  expect(freeSpot([card], { x: 400, y: 0, w: 100, h: 100 })).toEqual({ x: 400, y: 0 });
  const s = freeSpot([card], { x: 50, y: 50, w: 100, h: 100 });
  const overlaps = s.x < 200 + 24 && s.x + 100 + 24 > 0 && s.y < 200 + 24 && s.y + 100 + 24 > 0;
  expect(overlaps).toBe(false);
});

test("a nudged drop on open canvas moves a little off a card it would cover", () => {
  const card = { id: "a", type: "memo", position: { x: 130, y: -100 }, width: 200, height: 200, data: { text: "", author: "A" } } as BoardNode;
  const out = placeIncoming([card], [{ type: "text", text: "hi" }], { x: 0, y: 0 }, { fileUrl: (f) => f, taken: new Set(), free: "nudge" });
  const added = out[out.length - 1];
  const w = added.width ?? 184;
  const h = added.height ?? 184;
  const overlaps = added.position.x < 330 && added.position.x + w > 130 && added.position.y < 100 && added.position.y + h > -100;
  expect(overlaps).toBe(false);
  // It stays near where it was let go.
  expect(Math.hypot(added.position.x + w / 2, added.position.y + h / 2)).toBeLessThan(160);
});

test("a card taken from the Inbox again keeps the pins, the note, Like and Why its md holds (item 2)", () => {
  const md = '---\nkind: "Image"\nadded: "2026-12-02"\nverdict: "like"\nreason: "the overshoot"\npins:\n  - {"id":"p-1a2b3c4d","kind":"steal","text":"the overshoot","x":0.4,"y":0.3}\n---\nfrom the phone\n';
  const out = placeIncoming([], [file("a.png", "Image", { mdText: md })], { x: 0, y: 0 }, opts);
  expect(media(out[0]).data).toMatchObject({ verdict: "like", reason: "the overshoot", note: "from the phone\n", pins: [{ id: "p-1a2b3c4d", kind: "steal", text: "the overshoot" }] });
  const saved = toFiles(out, []).md.get("a.png.md")!;
  expect(saved).toBe(md);
});
