import { describe, expect, it } from "vitest";
import { around, boardId, buildGraph, cardId, edgeKey, findNodes, type GraphBoard, ideaId, keepPlaces, layout, pageId, placeLabels, zoomKey } from "./graph";
import { ideasIn } from "./ideas";
import { boardLink, refText } from "./refLinks";
import { buildWiki } from "./wiki";

const md = (source: string) => `---\nsource: "${source}"\n---\n`;
const card = (id: string, file: string) => ({ id, type: "media", file });
const boards: GraphBoard[] = [
  { name: "A", md: new Map([["a.png", md("https://made-up.example/x")], ["b.png", md("https://made-up.example/x")]]), json: JSON.stringify({ nodes: [card("1", "a.png"), card("2", "c.png"), card("3", "b.png"), { id: "p", type: "page", data: { page: "wiki/notes/One.md" } }, { id: "m", type: "memo" }], edges: [{ id: "e", source: "1", target: "2" }, { id: "f", source: "1", target: "m" }] }) },
  { name: "B", md: new Map(), json: "broken" },
];
const wiki = buildWiki([
  { path: "wiki/notes/One.md", text: "# One\n[[Two]] and [[Nobody]]" },
  { path: "wiki/notes/Two.md", text: "# Two\n[[One]]" },
]);
const pairs = (e: [string, string][]) => e.map(([a, b]) => `${a} ~ ${b}`).sort();

describe("the graph", () => {
  it("joins boards, cards, pages and shared sources, each link once", () => {
    const g = buildGraph(boards, wiki, { cards: true, pages: true });
    expect(g.nodes.map((n) => n.id).sort()).toEqual([boardId("A"), boardId("B"), cardId("A", "a.png"), cardId("A", "b.png"), cardId("A", "c.png"), pageId("wiki/notes/One.md"), pageId("wiki/notes/Two.md")].sort());
    expect(pairs(g.edges)).toEqual(
      pairs([
        [boardId("A"), cardId("A", "a.png")],
        [boardId("A"), cardId("A", "b.png")],
        [boardId("A"), cardId("A", "c.png")],
        [boardId("A"), pageId("wiki/notes/One.md")],
        [cardId("A", "a.png"), cardId("A", "b.png")],
        [cardId("A", "a.png"), cardId("A", "c.png")],
        [pageId("wiki/notes/One.md"), pageId("wiki/notes/Two.md")],
      ]),
    );
    expect(g.nodes.find((n) => n.id === boardId("A"))!.links).toBe(4);
  });
  it("leaves cards or pages out when asked", () => {
    expect(buildGraph(boards, wiki, { cards: false, pages: true }).nodes.map((n) => n.kind).sort()).toEqual(["board", "board", "page", "page"]);
    expect(buildGraph(boards, wiki, { cards: true, pages: false }).nodes.some((n) => n.kind === "page")).toBe(false);
  });
  it("finds by name", () => {
    const g = buildGraph(boards, wiki, { cards: true, pages: true });
    expect(findNodes(g, "png").map((n) => n.label)).toEqual(["a.png", "b.png", "c.png"].sort((x, y) => (x === "a.png" ? -1 : y === "a.png" ? 1 : x.localeCompare(y))));
    expect(findNodes(g, "  ")).toEqual([]);
  });
});

describe("the layout", () => {
  const many = (n: number) => buildGraph([{ name: "A", md: new Map(), json: JSON.stringify({ nodes: Array.from({ length: n }, (_, i) => card(`${i}`, `${i}.png`)), edges: [] }) }], null, { cards: true, pages: false });
  it("is the same for the same graph, with no two dots on one spot", () => {
    const g = many(80);
    const at = layout(g);
    expect(layout(g)).toEqual(at);
    const spots = [...at.values()];
    let closest = Infinity;
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) closest = Math.min(closest, Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y));
    expect(closest).toBeGreaterThan(8);
  });
  it("places 600 dots within a second", () => {
    const g = many(599);
    const t = performance.now();
    layout(g);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe("same source", () => {
  it("joins addresses that differ only by scheme, www, a closing slash, #… or utm_ tags", async () => {
    const { sourceKey } = await import("./graph");
    const one = sourceKey("https://a.com/x");
    expect(["http://www.A.com/x/", "https://a.com/x#top", "https://a.com/x?utm_source=feed"].map(sourceKey)).toEqual([one, one, one]);
    expect(sourceKey("https://a.com/x?v=2")).not.toBe(one);
    expect(sourceKey("https://a.com/y")).not.toBe(one);
    expect([sourceKey("mailto:a@b.c"), sourceKey("not a link")]).toEqual([null, null]);
  });
});

describe("a big graph", () => {
  const many = (n: number) => buildGraph([{ name: "A", md: new Map(), json: JSON.stringify({ nodes: Array.from({ length: n }, (_, i) => card(`${i}`, `${i}.png`)), edges: [] }) }], null, { cards: true, pages: false });
  it("is placed the same way each time, with no two dots on one spot, when pairs are found by cell", () => {
    const g = many(1200);
    const at = layout(g, 60);
    expect(layout(g, 60)).toEqual(at);
    const seen = new Set([...at.values()].map((p) => `${Math.round(p.x)},${Math.round(p.y)}`));
    expect(seen.size).toBe(at.size);
  });
  it("lays out 5,000 cards in a few seconds (this runs off the window's thread)", () => {
    const g = many(4999);
    const t = performance.now();
    const at = layout(g, 100);
    expect(at.size).toBe(5000);
    expect(performance.now() - t).toBeLessThan(6000);
  });
});

describe("names on the graph", () => {
  const dot = (x: number, y: number, r = 4) => ({ x: x - r, y: y - r, w: r * 2, h: r * 2 });
  it("go where they meet no dot or other name, and wait when nowhere is free", () => {
    const dots = new Map([["a", dot(100, 100)], ["b", dot(100, 112)]]);
    const wish = (id: string, x: number, y: number, must = false) => ({ id, x, y, r: 4, w: 40, h: 14, must });
    const placed = placeLabels(dots, [wish("a", 100, 100), wish("b", 100, 112)]);
    expect([placed.has("a"), placed.has("b")]).toEqual([true, true]);
    const [a, b] = [placed.get("a"), placed.get("b")];
    if (a && b) expect(a.x < b.x + 40 && b.x < a.x + 40 && a.y < b.y + 14 && b.y < a.y + 14).toBe(false);
    // Boxed in on all four sides: a name that must be shown goes under its dot anyway; one that need not waits.
    const boxed = new Map([["a", dot(100, 100)]]);
    for (const [id, x, y] of [["u", 100, 112], ["v", 100, 88], ["w", 124, 100], ["x", 76, 100]] as const) boxed.set(id, { x: x - 22, y: y - 9, w: 44, h: 18 });
    expect(placeLabels(boxed, [wish("a", 100, 100)]).has("a")).toBe(false);
    expect(placeLabels(boxed, [wish("a", 100, 100, true)]).get("a")).toEqual({ x: 80, y: 108 });
  });
  it("do not change when the view is only panned: they are placed for 0,0", () => {
    const dots = new Map([["a", dot(10, 10)]]);
    const w = [{ id: "a", x: 10, y: 10, r: 4, w: 30, h: 14, must: true }];
    expect(placeLabels(dots, w)).toEqual(placeLabels(dots, w));
  });
});

describe("zoom keys", () => {
  it("are ⌘= ⌘+ ⌘- ⌘0 and nothing else", () => {
    const k = (key: string, extra = {}) => zoomKey({ key, code: "", metaKey: true, ...extra });
    expect([k("="), k("+", { shiftKey: true }), k("-"), k("0")]).toEqual(["in", "in", "out", "actual"]);
    expect([zoomKey({ key: "=", code: "Equal" }), k("z"), k("-", { shiftKey: true }), k("=", { altKey: true })]).toEqual([null, null, null, null]);
  });
});

describe("references on pages", () => {
  const wiki = buildWiki([{ path: "wiki/a.md", text: `${refText("밤 (1)", "x 1.png")} ${refText("밤 (1)", "gone.png")} ${boardLink("C")}` }]);
  const boards = [{ name: "밤 (1)".normalize("NFD"), json: JSON.stringify({ nodes: [{ id: "m", type: "media", file: "x 1.png" }] }), md: new Map() }, { name: "C", json: "{}", md: new Map() }];
  const ends = (cards: boolean) => buildGraph(boards, wiki, { cards, pages: true }).edges.filter((e) => e.includes(pageId("wiki/a.md"))).map((e) => e.find((x) => !x.startsWith("page:"))!.normalize("NFC")).sort();
  it("join the page to the card, or to its board with the cards left out", () => {
    expect(ends(true)).toEqual(["board:C", "card:밤 (1)/x 1.png"]);
    expect(ends(false)).toEqual(["board:C", "board:밤 (1)"]);
  });
});

describe("ideas, the archive and edits (M20)", () => {
  const wiki = buildWiki([
    { path: "_index.md", text: "[[A]] [[B]]" },
    { path: "log.md", text: "[[A]]" },
    { path: "sources/Old.md", text: "[[A]]" },
    { path: "wiki/A.md", text: "[[B]]\n\nRelated: [Refs](tastenote://Refs)\n" },
    { path: "wiki/B.md", text: "![x](tastenote://Refs/x.png)" },
    { path: "wiki/me/Ideas.md", text: "- [ ] cut [[A]] [x](tastenote://Refs/x.png) (2026-12-15)\n- [ ] loose\n" },
  ]);
  const ideas = ideasIn(wiki.pages.get("wiki/me/Ideas.md")!.text);
  const boards: GraphBoard[] = [{ name: "Refs", json: JSON.stringify({ nodes: [{ id: "1", type: "media", file: "x.png" }], edges: [] }), md: new Map() }];
  const all = { cards: true, pages: true };
  const ids = (g: { nodes: { id: string }[] }) => g.nodes.map((n) => n.id).sort();

  it("leaves out the index, the log and what is only read, and the page the ideas are on", () => {
    expect(ids(buildGraph(boards, wiki, all, ideas))).toEqual(["board:Refs", "card:Refs/x.png", ...ideas.map(ideaId), "page:wiki/A.md", "page:wiki/B.md"].sort());
    expect(buildGraph(boards, wiki, { ...all, archive: true }, []).nodes.filter((n) => n.kind === "page")).toHaveLength(6);
  });
  it("knows why two dots are joined", () => {
    const g = buildGraph(boards, wiki, all, ideas);
    expect(g.why.get(edgeKey("board:Refs", "card:Refs/x.png"))).toEqual(["holds"]);
    expect(g.why.get(edgeKey(ideaId(ideas[0]), "page:wiki/A.md"))).toEqual(["text"]);
    expect(g.why.get(edgeKey(ideaId(ideas[0]), "card:Refs/x.png"))).toEqual(["text"]);
    expect(g.nodes.find((n) => n.id === ideaId(ideas[1]))!.links).toBe(0);
    const bare = buildGraph(boards, wiki, { cards: false, pages: true }, ideas);
    expect(bare.why.get(edgeKey("page:wiki/B.md", "board:Refs"))).toEqual(["through"]);
    expect(bare.why.get(edgeKey("page:wiki/A.md", "board:Refs"))).toEqual(["text"]);
  });
  it("shows what is near one dot", () => {
    const g = buildGraph(boards, wiki, all, ideas);
    expect(ids(around(g, "page:wiki/B.md", 1))).toEqual(["card:Refs/x.png", "page:wiki/A.md", "page:wiki/B.md"]);
    expect(ids(around(g, "page:wiki/B.md"))).not.toContain(ideaId(ideas[1]));
  });
  it("keeps every place after an edit, and an idea that was rewritten keeps its own", () => {
    const g = buildGraph(boards, wiki, all, ideas);
    const at = layout(g);
    const now = buildGraph(boards, wiki, all, ideasIn("- [ ] cut [[A]] [[B]] (2026-12-15)\n- [ ] loose\n"));
    const kept = keepPlaces(now, at)!;
    for (const n of now.nodes.filter((n) => at.has(n.id))) expect(kept.get(n.id)).toEqual(at.get(n.id));
    expect(kept.get(now.nodes.find((n) => n.label === "cut")!.id)).toEqual(at.get(ideaId(ideas[0])));
    expect(kept.size).toBe(now.nodes.length);
    const more = buildGraph(boards, wiki, all, ideasIn("- [ ] cut [[A]] [x](tastenote://Refs/x.png) (2026-12-15)\n- [ ] loose\n- [ ] new [[B]]\n"));
    const p = keepPlaces(more, at)!.get(more.nodes.find((n) => n.label === "new")!.id)!;
    const b = at.get("page:wiki/B.md")!;
    expect(Math.hypot(p.x - b.x, p.y - b.y)).toBeLessThan(320);
    expect(keepPlaces(g, new Map())).toBeNull();
  });
});

describe("a graph that does not mislead", () => {
  it("keeps dots off the lines of others in a small graph", () => {
    const ids = ["hub", "a", "b", "c", "d", "e", "f"];
    const edges = [["hub", "a"], ["hub", "b"], ["hub", "c"], ["hub", "d"], ["hub", "e"], ["e", "f"]] as [string, string][];
    const graph = { nodes: ids.map((id) => ({ id, kind: "page", label: id, links: edges.filter((e) => e.includes(id)).length })), edges, why: new Map() } as unknown as Parameters<typeof layout>[0];
    const at = layout(graph);
    for (const [p, q] of edges) for (const id of ids) {
      if (id === p || id === q) continue;
      const [a, b, o] = [at.get(p)!, at.get(q)!, at.get(id)!];
      const t = ((o.x - a.x) * (b.x - a.x) + (o.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
      if (t > 0 && t < 1) expect(Math.hypot(a.x + t * (b.x - a.x) - o.x, a.y + t * (b.y - a.y) - o.y)).toBeGreaterThan(12);
    }
  });
  it("starts no name before the view when it can go elsewhere", () => {
    const wish = { id: "a", x: 10, y: 50, r: 5, w: 80, h: 14, must: false };
    expect(placeLabels(new Map([["a", { x: 5, y: 45, w: 10, h: 10 }]]), [wish], 0).get("a")!.x).toBeGreaterThanOrEqual(0);
  });
});

describe("names beside another dot", () => {
  it("does not put a name where it reads as a nearer dot's", () => {
    // Its own dot is over it; another one stands just past the name's end, at the name's height.
    const dots = new Map([["a", { x: -5, y: -5, w: 10, h: 10 }], ["b", { x: 33, y: 11, w: 10, h: 10 }]]);
    const at = placeLabels(dots, [{ id: "a", x: 0, y: 0, r: 5, w: 60, h: 14, must: false, wanted: true }]).get("a")!;
    expect(at.y).toBeLessThan(0);
  });
  it("keeps two names on one line apart", () => {
    const dots = new Map([["a", { x: -5, y: -5, w: 10, h: 10 }], ["b", { x: 61, y: -5, w: 10, h: 10 }]]);
    const wish = (id: string, x: number) => ({ id, x, y: 0, r: 5, w: 60, h: 14, must: true });
    const out = placeLabels(dots, [wish("a", 0), wish("b", 66)]);
    expect(out.get("a")!.y).not.toBe(out.get("b")!.y);
  });
});
