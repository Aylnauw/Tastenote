import { describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import type { BoardNode, MediaData } from "../board/types";
import { fromFiles, toFiles } from "../store/format";
import { pageFromLink, setLive, setWhole, sizeLive } from "../web/pageCard";
import { openPages, searchOpen } from "./opened";
import { AWAKE_MAX, awakeOf, canLive, holes, keyOf, onScreen, pageSize, SCREEN_NAMES, SCREENS, screenOf, type Spot, spotsOf } from "./live";

type Media = Extract<BoardNode, { type: "media" }>;
const media = (id: string, data: Partial<MediaData>, x = 0, y = 0): Media => ({
  id, type: "media", position: { x, y }, data: { kind: "Link", name: id, file: `${id}.md`, src: "", tw: 460, ar: 2, verdict: null, source: `https://${id}.example/`, ...data },
});
const live = (d: MediaData) => !!d.live && canLive(d);
const spot = (id: string, x: number, y = 0): Spot => ({ id, node: id, url: `https://${id}.example/`, at: { x, y, w: 400, h: 600 } });

describe("which cards are living pages", () => {
  it("takes links marked live with a web address, at their place on the board", () => {
    const frame: BoardNode = { id: "f", type: "frame", position: { x: 1000, y: 100 }, width: 600, height: 1000, data: { title: "" } };
    const nodes = [frame, media("a", { live: true }, 10, 20), media("pic", {}), media("bad", { live: true, source: "file:///etc/passwd" }), { ...media("in", { live: true }, 5, 6), parentId: "f" }];
    expect(spotsOf("B", nodes, live)).toEqual([
      { id: keyOf("B", "a", { source: "https://a.example/" }), node: "a", url: "https://a.example/", at: { x: 10, y: 20, w: 460, h: 920 } },
      { id: keyOf("B", "in", { source: "https://in.example/" }), node: "in", url: "https://in.example/", at: { x: 1005, y: 106, w: 460, h: 920 } },
    ]);
  });
  it("keeps a page under its link too: a new card that takes a deleted card's id is another page", () => {
    const at = (source: string) => spotsOf("B", [media("media-1", { live: true, source })], live)[0].id;
    expect(at("https://a.example/")).not.toBe(at("https://b.example/"));
    expect(at("https://a.example/")).toBe(at("https://a.example/"));
  });
  it("opens a video's page wide", () => {
    expect(pageSize("https://www.youtube.com/watch?v=x").w).toBeGreaterThan(pageSize("https://x.com/NASA").w);
    expect(pageSize("https://notyoutube.com/").w).toBe(pageSize("https://x.com/").w);
  });
});

describe("a video's link", () => {
  const reel = "https://www.instagram.com/reel/DhAPVrixVgE/?fqnt=x";
  it("is the video alone, in its own shape, and another page once it shows the whole one", () => {
    const [alone] = spotsOf("B", [media("a", { live: true, source: reel })], live);
    expect(alone).toMatchObject({ url: "https://www.instagram.com/reel/DhAPVrixVgE/", video: true, only: true });
    const [page] = spotsOf("B", [media("a", { live: true, source: reel, whole: true })], live);
    expect(page).toMatchObject({ url: reel });
    expect(page.video ?? page.only).toBeUndefined();
    expect(page.id).not.toBe(alone.id);
    expect(pageSize(reel).h).toBeGreaterThan(pageSize(reel).w);
    expect(pageSize("https://youtu.be/aqz-KE-bpKQ")).toEqual({ w: 800, h: 450 });
    expect(pageSize("https://youtu.be/aqz-KE-bpKQ", true)).toEqual(pageSize("https://www.youtube.com/@blender"));
  });
  it("goes to its whole page and back", () => {
    const on = setLive([media("a", { source: reel })], "a", pageSize(reel));
    const whole = setWhole(on, "a", true, pageSize(reel, true))[0].data as MediaData;
    expect(whole).toMatchObject({ live: true, whole: true, tw: pageSize(reel, true).w });
    const back = setWhole(setWhole(on, "a", true, pageSize(reel, true)), "a", false, pageSize(reel));
    expect(back[0].data).toEqual(on[0].data);
    expect((setLive(setWhole(on, "a", true, pageSize(reel, true)), "a", null)[0].data as MediaData).whole).toBeUndefined();
  });
});

describe("which pages are awake", () => {
  const view = { x: 0, y: 0, w: 1000, h: 800 };
  it("wakes what is in sight or close, and lets what left linger for a while", () => {
    const seen = new Map<string, number>();
    const all = [spot("a", 100), spot("near", 1300), spot("far", 9000)];
    expect([...awakeOf(all, view, seen, 0)]).toEqual(["a", "near"]);
    const away = { ...view, x: 8800 };
    expect([...awakeOf(all, away, seen, 10_000)].sort()).toEqual(["a", "far", "near"]);
    expect([...awakeOf(all, away, seen, 200_000)]).toEqual(["far"]);
  });
  it("never wakes more than the limit, nearest the middle first, and always the one in use", () => {
    const many = Array.from({ length: 30 }, (_, i) => spot(`p${i}`, i * 40));
    const on = awakeOf(many, view, new Map(), 0, "p29");
    expect(on.size).toBe(AWAKE_MAX);
    expect(on.has("p29")).toBe(true);
    expect(on.has("p7")).toBe(true);
  });
});

describe("where they are on screen", () => {
  it("follows the board's offset and zoom, and cuts a hole for each", () => {
    expect(onScreen({ x: 10, y: 20, w: 100, h: 200 }, 5, 6, 0.5)).toEqual({ x: 10, y: 16, w: 50, h: 100 });
    expect(holes(10, 10, [{ x: 1, y: 2, w: 3, h: 4 }])).toBe("M0 0h10v10h-10zM1 2h3v4h-3z");
  });
});

describe("the card", () => {
  it("is saved as live and read back; only a link can be", () => {
    const { board, md } = toFiles([media("a", { live: true }), media("b", {})], []);
    expect(board.nodes.map((n) => "live" in n)).toEqual([true, false]);
    const back = fromFiles({ board, md, files: new Set(["a.md", "b.md"]), fileUrl: (f) => f });
    expect(back.nodes.map((n) => n.type === "media" && n.data.live)).toEqual([true, undefined]);
    const odd = fromFiles({ board: { version: 1, nodes: [{ id: "i", type: "media", file: "a.png", position: { x: 0, y: 0 }, tw: 9, ar: 1, live: true }], edges: [] }, md: new Map(), files: new Set(["a.png"]), fileUrl: (f) => f });
    expect(odd.nodes[0].type === "media" && odd.nodes[0].data.live).toBeFalsy();
  });
  it("turns into a living page and back, around the same middle", () => {
    const on = setLive([media("a", { tw: 280, ar: 1 }, 100, 50)], "a", { w: 460, h: 760 });
    expect(on[0]).toMatchObject({ position: { x: 10, y: 50 }, data: { live: true, tw: 460 } });
    const off = setLive(on, "a", null);
    expect(off[0]).toMatchObject({ position: { x: 100, y: 50 }, data: { tw: 280 } });
    expect((off[0] as Media).data.live).toBeUndefined();
  });
  it("made from a dragged link lies where it was let go, joined to its page", () => {
    const edges: Edge[] = [];
    const r = pageFromLink([media("a", { live: true })], edges, "a", "https://b.example/x", { x: 1000, y: 400 }, { w: 400, h: 600 }, new Set())!;
    const made = r.nodes.find((n) => n.id === r.id)!;
    expect(made).toMatchObject({ position: { x: 800, y: 100 }, data: { live: true, source: "https://b.example/x", tw: 400 } });
    expect(r.edges).toHaveLength(1);
    expect(r.edges[0]).toMatchObject({ source: "a", target: r.id, sourceHandle: "r", targetHandle: "l" });
    expect(pageFromLink([], edges, "gone", "https://b.example/", { x: 0, y: 0 }, { w: 1, h: 1 }, new Set())).toBeNull();
  });
});

describe("the open pages of every board", () => {
  const nodes = [media("b", { live: true }, 500), media("a", { live: true, mdText: "---\nkind: link\ntitle: Grid systems\n---\n" }, 0), media("pic", {})];
  const away = [{ board: "Other", card: media("z", { live: true }).data }, { board: "Other", card: media("p", {}).data }, { board: "B", card: media("a", { live: true }).data }];
  const pages = openPages("B", nodes, away, { [keyOf("B", "b", { source: "https://b.example/" })]: { url: "https://moved.example/", title: "Now here", canBack: false, depth: 0, canForward: false, loading: false, failed: null } }, live);
  it("lists this board's first, by what they show now", () => {
    expect(pages.map((p) => [p.board, p.id, p.title, p.site])).toEqual([["B", "a", "Grid systems", "a.example"], ["B", "b", "Now here", "moved.example"], ["Other", null, "z.example", "z.example"]]);
  });
  it("finds them by title, site and board", () => {
    expect(searchOpen("", pages)).toHaveLength(3);
    expect(searchOpen("grid", pages).map((h) => h.id)).toEqual(["a"]);
    expect(searchOpen("other z", pages)).toMatchObject([{ kind: "away", board: "Other", file: "z.md" }]);
    expect(searchOpen("nothing", pages)).toEqual([]);
  });
});

describe("sizeLive", () => {
  it("sets a living page to a screen's size, its top left in place, and knows the screen again", () => {
    for (const s of SCREEN_NAMES) {
      const on = setLive([media("a", { tw: 280, ar: 1 }, 100, 50)], "a", { w: 460, h: 760 });
      const [n] = sizeLive(on, "a", SCREENS[s]);
      if (n.type !== "media") throw new Error("not a card");
      expect(n.position).toEqual(on[0].position);
      expect(screenOf(n.data.tw, Math.round(n.data.tw * n.data.ar))).toBe(s);
    }
    expect(screenOf(460, 760)).toBeUndefined();
  });

  it("goes to an open spot when it would cover a card it did not touch, and stays when it would not", () => {
    const [page] = setLive([media("a", { tw: 280, ar: 1 }, 0, 0)], "a", { w: 460, h: 760 });
    const beside = media("b", { tw: 280, ar: 1 }, page.position.x + 500, 0);
    const pc = sizeLive([page, beside], "a", SCREENS.PC)[0];
    const { x, y } = pc.position;
    const clear = x >= beside.position.x + 280 || x + 1440 <= beside.position.x || y >= 280 || y + 900 <= 0;
    expect(clear).toBe(true);
    expect(sizeLive([page, beside], "a", SCREENS.Phone)[0].position).toEqual(page.position);
    // One already over it was put there by hand.
    const over = media("b", { tw: 280, ar: 1 }, page.position.x + 100, 0);
    expect(sizeLive([page, over], "a", SCREENS.PC)[0].position).toEqual(page.position);
  });

  it("leaves a picture card as it is", () => {
    const card = [media("a", { tw: 280, ar: 1 }, 100, 50)];
    expect(sizeLive(card, "a", SCREENS.PC)).toEqual(card);
  });
});
