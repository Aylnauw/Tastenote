// Boards, wiki pages, cards and ideas as a graph (M16, M20), and where each dot goes. Only links that are
// there: a board holds a card or a page, a page links a page, an arrow joins two cards, two cards share a
// source address, a page or an idea leads to a card, a board or a page. Links are changed in connect.ts.

import { allLinks, plain, splitIdea, type Thing, thingKey } from "./connect";
import { type Idea, ideasPath } from "./ideas";
import { parseMd } from "./md";
import { refsIn } from "./refLinks";
import { openPageName, type Wiki } from "./wiki";
import { fold, nfc } from "./text";

export type GraphKind = "board" | "page" | "card" | "idea";
export type GraphNode = { id: string; kind: GraphKind; label: string; board?: string; file?: string; page?: string; idea?: Idea; links: number };
/** Why two dots are joined: the card is on the board, an arrow, one source address, words on a page or in an idea, or (with the cards left out) words that lead to a card of the board. */
export type Why = "holds" | "arrow" | "source" | "text" | "through";
/** `why`: by `edgeKey`. */
export type Graph = { nodes: GraphNode[]; edges: [string, string][]; why: Map<string, Why[]> };
export const edgeKey = (a: string, b: string) => (a < b ? `${a}\n\n${b}` : `${b}\n\n${a}`);
/** What a dot stands for. */
export const thingOfNode = (n: GraphNode): Thing =>
  n.kind === "page" ? { kind: "page", path: n.page! } : n.kind === "board" ? { kind: "board", board: n.board! } : n.kind === "card" ? { kind: "card", board: n.board!, file: n.file! } : { kind: "idea", idea: n.idea! };
/** A board as read: board.json's text, and each card's md text by file name. */
export type GraphBoard = { name: string; json: string | null; md: ReadonlyMap<string, string> };

export const boardId = (name: string) => `board:${name}`;
export const cardId = (board: string, file: string) => `card:${board}/${file}`;
export const pageId = (path: string) => `page:${path}`;
export const ideaId = (idea: Pick<Idea, "line" | "nth">) => thingKey({ kind: "idea", idea: { ...idea, text: "" } });
/** Dots left out unless asked for: places that are only read, and the index, which links to every page. */
export const archived = (path: string) => path === "_index.md" || !path.startsWith("wiki/");

type Raw = { id?: unknown; type?: unknown; file?: unknown; data?: { page?: unknown }; source?: unknown; target?: unknown };

export function buildGraph(boards: GraphBoard[], wiki: Wiki | null, show: { cards: boolean; pages: boolean; archive?: boolean }, ideas: readonly Idea[] = []): Graph {
  const why: Graph["why"] = new Map();
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, [string, string]>();
  const add = (n: Omit<GraphNode, "links">) => void (nodes.has(n.id) || nodes.set(n.id, { ...n, links: 0 }));
  const join = (a: string, b: string, by: Why) => {
    if (a === b || !nodes.has(a) || !nodes.has(b)) return;
    const key = edgeKey(a, b);
    const known = why.get(key);
    if (known) {
      if (!known.includes(by)) known.push(by);
      return;
    }
    why.set(key, [by]);
    edges.set(key, a < b ? [a, b] : [b, a]);
    nodes.get(a)!.links++;
    nodes.get(b)!.links++;
  };
  if (show.pages && wiki) {
    // With ideas in sight, the page that holds them is not a dot of its own: it would join them all.
    const own = ideas.length > 0 ? ideasPath(wiki) : null;
    for (const p of wiki.pages.values()) if (p.path !== own && (show.archive || !archived(p.path))) add({ id: pageId(p.path), kind: "page", label: openPageName(p.path), page: p.path });
    for (const p of wiki.pages.values()) {
      for (const target of p.links) {
        const to = wiki.resolve(target);
        if (to) join(pageId(p.path), pageId(to), "text");
      }
    }
  }
  const bySource = new Map<string, string[]>();
  for (const b of boards) {
    add({ id: boardId(b.name), kind: "board", label: b.name, board: b.name });
    let v: { nodes?: unknown; edges?: unknown };
    try {
      v = JSON.parse(b.json ?? "") as typeof v;
    } catch {
      continue;
    }
    const byNode = new Map<string, string>();
    for (const n of (Array.isArray(v.nodes) ? v.nodes : []) as Raw[]) {
      if (n?.type === "page" && typeof n.data?.page === "string" && show.pages) {
        // A board names a page by its path; one that is not there is no dot.
        const at = wiki?.at(n.data.page);
        if (at) join(boardId(b.name), pageId(at), "holds");
      }
      if (n?.type !== "media" || typeof n.file !== "string" || !show.cards) continue;
      const id = cardId(b.name, n.file);
      add({ id, kind: "card", label: n.file.replace(/\.md$/, ""), board: b.name, file: n.file });
      join(boardId(b.name), id, "holds");
      if (typeof n.id === "string") byNode.set(n.id, id);
      const md = b.md.get(n.file);
      const source = md === undefined ? undefined : parseMd(md).front.source;
      const key = source ? sourceKey(source) : null;
      if (key) bySource.set(key, [...new Set([...(bySource.get(key) ?? []), id])]);
    }
    for (const e of (Array.isArray(v.edges) ? v.edges : []) as Raw[]) {
      const [a, z] = [byNode.get(String(e?.source)), byNode.get(String(e?.target))];
      if (a && z) join(a, z, "arrow");
    }
  }
  // Names on a page are composed; a folder's may not be.
  const byName = new Map([...nodes.keys()].map((id) => [nfc(id), id]));
  const lead = (from: string, board: string, file: string | null) => {
    const card = file === null ? undefined : byName.get(nfc(cardId(board, file)));
    // With the cards left out, what leads to one is joined to its board.
    const to = card ?? (show.cards && file !== null ? undefined : byName.get(nfc(boardId(board))));
    if (to) join(from, to, file !== null && !card ? "through" : "text");
  };
  if (show.pages && wiki) for (const p of wiki.pages.values()) for (const r of refsIn(p.text)) lead(pageId(p.path), r.board, r.file);
  for (const i of ideas) {
    const id = ideaId(i);
    add({ id, kind: "idea", label: plain(splitIdea(i.text).words || i.text), idea: i });
    for (const { end } of allLinks(i.text)) {
      if (end.kind !== "page") lead(id, end.board, end.kind === "card" ? end.file : null);
      else {
        const to = wiki?.resolve(end.name);
        if (to) join(id, pageId(to), "text");
      }
    }
  }
  // A chain, not every pair: ten cards from one page stay readable.
  for (const ids of bySource.values()) for (let i = 1; i < ids.length; i++) join(ids[i - 1], ids[i], "source");
  return { nodes: [...nodes.values()], edges: [...edges.values()], why };
}

/** The dots within two steps of `id`, and the links between them. */
export function around(graph: Graph, id: string, steps = 2): Graph {
  const near = new Set([id]);
  for (let i = 0; i < steps; i++) {
    const now = new Set(near);
    for (const [a, b] of graph.edges) {
      if (now.has(a)) near.add(b);
      if (now.has(b)) near.add(a);
    }
  }
  return { nodes: graph.nodes.filter((n) => near.has(n.id)), edges: graph.edges.filter(([a, b]) => near.has(a) && near.has(b)), why: graph.why };
}

/**
 * Where the dots go when a graph has only changed a little since `at` was placed: all stay, and a new one comes
 * beside what it is joined to. Null when more than a few are new: then everything is placed anew.
 */
export function keepPlaces(graph: Graph, at: ReadonlyMap<string, Point>): Map<string, Point> | null {
  const fresh = graph.nodes.filter((n) => !at.has(n.id));
  if (at.size === 0 || fresh.length > 4 || at.size - (graph.nodes.length - fresh.length) > 4) return null;
  const out = new Map(graph.nodes.flatMap((n) => (at.has(n.id) ? [[n.id, at.get(n.id)!] as const] : [])));
  for (const n of fresh) {
    const edge = graph.edges.find(([a, b]) => (a === n.id && out.has(b)) || (b === n.id && out.has(a)));
    const by = edge && out.get(edge[0] === n.id ? edge[1] : edge[0])!;
    // An idea that was rewritten has a new line, so it is a new dot: it takes the place the old one left.
    const left = n.kind === "idea" ? [...at].find(([id]) => id.startsWith("idea:") && !out.has(id) && !graph.nodes.some((x) => x.id === id)) : undefined;
    const c = by ?? { x: 0, y: Math.max(...[...out.values()].map((p) => p.y), 0) + LINK };
    const free = [...Array(24).keys()].map((i) => ({ x: c.x + Math.cos(i * 2.4) * LINK * (1 + i / 12), y: c.y + Math.sin(i * 2.4) * LINK * (1 + i / 12) })).find((p) => [...out.values()].every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 40));
    out.set(n.id, left ? left[1] : by ? (free ?? { x: c.x + LINK, y: c.y }) : c);
  }
  return out;
}

export type Point = { x: number; y: number };

/** How long a link likes to be, in px: in a big graph, and in one small enough to have room for names and pictures. */
const SHORT = 70;
const LINK = 104;
/** How far a dot keeps from a line that is not its own. */
const CLEAR = 22;
const ROOMY = 160;
/** Dots farther apart than this do not push each other (less for a big graph, where it counts). */
const REACH = 400;
const REACH_BIG = 220;
/** From this many dots, pairs are found by cell instead of by trying them all. */
const GRID_FROM = 300;

/**
 * Places by a small force layout: links pull, dots push apart, everything leans to the middle. No
 * chance in it: the same graph gives the same picture.
 */
export function layout(graph: Graph, steps = 300): Map<string, Point> {
  const n = graph.nodes.length;
  const gap = n <= ROOMY ? 104 : SHORT;
  const reach = n <= GRID_FROM ? REACH : REACH_BIG;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  // Started on a sunflower spiral, so no two begin on one spot.
  for (let i = 0; i < n; i++) {
    const r = 24 * Math.sqrt(i + 0.5);
    const a = i * 2.399963229728653;
    x[i] = r * Math.cos(a);
    y[i] = r * Math.sin(a);
  }
  const index = new Map(graph.nodes.map((node, i) => [node.id, i]));
  const pairs = graph.edges.map(([a, b]) => [index.get(a)!, index.get(b)!]);
  const degree = graph.nodes.map((node) => Math.max(1, node.links));
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let step = 0; step < steps; step++) {
    const heat = 30 * (1 - step / steps) + 0.5;
    dx.fill(0);
    dy.fill(0);
    const push = (i: number, j: number) => {
      const ex = x[i] - x[j];
      const ey = y[i] - y[j];
      const d2 = ex * ex + ey * ey || 0.01;
      // Far pairs hardly push each other.
      if (d2 > reach * reach) return;
      const f = (gap * gap) / d2;
      dx[i] += ex * f;
      dy[i] += ey * f;
      dx[j] -= ex * f;
      dy[j] -= ey * f;
    };
    if (n <= GRID_FROM) {
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) push(i, j);
    } else {
      // Only dots in the same or a next cell can be within reach: near pairs, not all pairs.
      const cells = new Map<number, number[]>();
      for (let i = 0; i < n; i++) {
        const key = Math.floor(x[i] / reach) * 65536 + Math.floor(y[i] / reach);
        const cell = cells.get(key);
        if (cell) cell.push(i);
        else cells.set(key, [i]);
      }
      for (const [key, here] of cells) {
        const cx = Math.round(key / 65536);
        const cy = key - cx * 65536;
        for (let a = 0; a < here.length; a++) for (let b = a + 1; b < here.length; b++) push(here[a], here[b]);
        // Each pair of cells once: this cell with the four to its right and below.
        for (const [ox, oy] of [[1, -1], [1, 0], [1, 1], [0, 1]]) {
          const there = cells.get((cx + ox) * 65536 + cy + oy);
          if (there) for (const i of here) for (const j of there) push(i, j);
        }
      }
    }
    // A line that runs through a dot it does not join reads as two links: in a small graph dots keep off the lines.
    if (n <= ROOMY && step > steps / 2) {
      for (const [a, b] of pairs) {
        const [ux, uy] = [x[b] - x[a], y[b] - y[a]];
        const len2 = ux * ux + uy * uy || 1;
        for (let i = 0; i < n; i++) {
          if (i === a || i === b) continue;
          const t = ((x[i] - x[a]) * ux + (y[i] - y[a]) * uy) / len2;
          if (t <= 0 || t >= 1) continue;
          const [ox, oy] = [x[i] - x[a] - t * ux, y[i] - y[a] - t * uy];
          const d = Math.hypot(ox, oy);
          if (d >= CLEAR) continue;
          // On the line itself either side will do.
          const [nx, ny] = d > 0.01 ? [ox / d, oy / d] : [-uy / Math.sqrt(len2), ux / Math.sqrt(len2)];
          dx[i] += nx * (CLEAR - d);
          dy[i] += ny * (CLEAR - d);
        }
      }
    }
    for (const [a, b] of pairs) {
      const ex = x[a] - x[b];
      const ey = y[a] - y[b];
      const f = Math.sqrt(ex * ex + ey * ey) / gap;
      // A dot with many links is pulled less by each.
      dx[a] -= (ex * f) / Math.sqrt(degree[a]);
      dy[a] -= (ey * f) / Math.sqrt(degree[a]);
      dx[b] += (ex * f) / Math.sqrt(degree[b]);
      dy[b] += (ey * f) / Math.sqrt(degree[b]);
    }
    for (let i = 0; i < n; i++) {
      // A window is wider than it is high, and so is a small graph.
      dx[i] -= x[i] * (n <= ROOMY ? 0.035 : 0.06);
      dy[i] -= y[i] * (n <= ROOMY ? 0.1 : 0.06);
      const d = Math.hypot(dx[i], dy[i]);
      if (d === 0) continue;
      const k = Math.min(d, heat) / d;
      x[i] += dx[i] * k;
      y[i] += dy[i] * k;
    }
  }
  // Dots with no link would drift far off and shrink everything else: they wait in rows under the rest.
  const held = graph.nodes.flatMap((node, i) => (node.links > 0 ? [i] : []));
  const lone = graph.nodes.flatMap((node, i) => (node.links === 0 ? [i] : []));
  if (held.length > 0 && lone.length > 0) {
    const left = Math.min(...held.map((i) => x[i]));
    const right = Math.max(...held.map((i) => x[i]));
    const bottom = Math.max(...held.map((i) => y[i]));
    const across = Math.max(1, Math.floor((right - left) / gap) + 1);
    lone.forEach((i, n) => {
      x[i] = left + (n % across) * gap;
      y[i] = bottom + gap * (1 + Math.floor(n / across));
    });
  }
  return new Map(graph.nodes.map((node, i) => [node.id, { x: x[i], y: y[i] }]));
}

/** The dots whose name holds every word, most linked first. */
export function findNodes(graph: Graph, query: string): GraphNode[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return graph.nodes.filter((n) => words.every((w) => fold(n.label).includes(w))).sort((a, b) => b.links - a.links || a.label.localeCompare(b.label));
}

/** One key for addresses that name the same page: scheme, host case, "www.", a closing slash, "#…" and utm_ tags do not count. */
export function sourceKey(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  for (const k of [...url.searchParams.keys()]) if (/^utm_/i.test(k)) url.searchParams.delete(k);
  const query = url.searchParams.toString();
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.hostname.toLowerCase().replace(/^www\./, "")}${url.port ? `:${url.port}` : ""}${path}${query ? `?${query}` : ""}`;
}

/** ⌘= / ⌘- / ⌘0 (and ⌘+), as on a board. */
export function zoomKey(e: { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }): "in" | "out" | "actual" | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  if (e.code === "Equal" || e.key === "=" || e.key === "+") return "in";
  if (e.shiftKey) return null;
  if (e.code === "Minus" || e.key === "-") return "out";
  if (e.code === "Digit0" || e.key === "0") return "actual";
  return null;
}

type Rect = { x: number; y: number; w: number; h: number };
const CELL = 48;

/** Rectangles found by place, so that a label asks only about the few near it. */
export function rectIndex(rects: Rect[] = []) {
  const cells = new Map<string, Rect[]>();
  const each = (r: Rect, f: (cell: string) => void) => {
    for (let cx = Math.floor(r.x / CELL); cx <= Math.floor((r.x + r.w) / CELL); cx++) for (let cy = Math.floor(r.y / CELL); cy <= Math.floor((r.y + r.h) / CELL); cy++) f(`${cx},${cy}`);
  };
  const add = (r: Rect) => each(r, (c) => (cells.get(c) ?? cells.set(c, []).get(c)!).push(r));
  const hits = (r: Rect, skip?: Rect) => {
    let found = false;
    each(r, (c) => {
      if (!found) found = (cells.get(c) ?? []).some((t) => t !== skip && r.x < t.x + t.w && t.x < r.x + r.w && r.y < t.y + t.h && t.y < r.y + r.h);
    });
    return found;
  };
  rects.forEach(add);
  return { add, hits };
}

export type LabelWish = { id: string; x: number; y: number; r: number; w: number; h: number; must: boolean; /** Gets a name in a tight spot too. */ wanted?: boolean };

/** How far a name keeps from a dot that is not its own: closer, it would read as that one's. */
const APART = 7;
/** The same beside a dot, at its height, where a name is looked for first. */
const BESIDE = 14;
/** Between two names on one line. */
const GAP = 12;

/**
 * Where each name goes: under its dot, else above, right, left, where it meets no dot or other name (its own dot
 * aside). A name that fits nowhere waits (left out) unless `must`. In the order given, the first has the first pick.
 * Positions are for a view panned to 0,0: panning moves everything alike, so they are placed once per zoom.
 * `dots`: each dot's square by its id. `left`: where the view begins; no name starts before it if it can go elsewhere.
 */
export function placeLabels(dots: ReadonlyMap<string, Rect>, wishes: LabelWish[], left = -Infinity): Map<string, { x: number; y: number }> {
  const index = rectIndex([...dots.values()]);
  const dotsOnly = rectIndex([...dots.values()]);
  const out = new Map<string, { x: number; y: number }>();
  for (const l of wishes) {
    const spots = [
      { x: l.x - l.w / 2, y: l.y + l.r + 4 },
      { x: l.x - l.w / 2, y: l.y - l.r - 4 - l.h },
      { x: l.x + l.r + 6, y: l.y - l.h / 2 },
      { x: l.x - l.r - 6 - l.w, y: l.y - l.h / 2 },
    ];
    const corners = [
      { x: l.x + l.r + 2, y: l.y + l.r },
      { x: l.x - l.r - 2 - l.w, y: l.y + l.r },
      { x: l.x + l.r + 2, y: l.y - l.r - l.h },
      { x: l.x - l.r - 2 - l.w, y: l.y - l.r - l.h },
    ];
    const sight = (all: { x: number; y: number }[]) => (l.x < left ? all : all.filter((s) => s.x >= left));
    const inSight = sight(spots);
    const own = dots.get(l.id);
    const free = (s: { x: number; y: number }) => !index.hits({ x: s.x, y: s.y, w: l.w, h: l.h }, own);
    const apart = (s: { x: number; y: number }) => !dotsOnly.hits({ x: s.x - APART, y: s.y - APART, w: l.w + 2 * APART, h: l.h + 2 * APART }, own);
    const beside = (s: { x: number; y: number }) => dotsOnly.hits({ x: s.x - BESIDE, y: s.y + 2, w: l.w + 2 * BESIDE, h: l.h - 4 }, own);
    const spot = inSight.find((s) => free(s) && apart(s) && !beside(s)) ?? (l.must || l.wanted ? [...inSight, ...sight(corners)].find((s) => free(s) && !beside(s)) : undefined) ?? (l.must ? (inSight[0] ?? spots[0]) : null);
    if (!spot) continue;
    index.add({ x: spot.x - GAP, y: spot.y, w: l.w + 2 * GAP, h: l.h });
    out.set(l.id, spot);
  }
  return out;
}
