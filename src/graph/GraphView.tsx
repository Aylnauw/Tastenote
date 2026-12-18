// The graph (M16, M20): boards, wiki pages, cards and ideas and the links between them, drawn on a canvas.
// A press picks a dot or a link and shows its panel; a second press opens the dot. Dragging from the handle
// beside a dot joins it to another. Links are text on a page or in an idea, so joining and parting write there.

import { type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../board/icons";
import type { Arrows } from "../board/useArrows";
import type { BoardRef } from "../board/types";
import { isComposingKey } from "../board/uiState";
import { kindOf } from "../ingest/rules";
import type { BoardFs } from "../store/fs";
import { bondOf, plain, splitIdea, type Thing, thingKey } from "../store/connect";
import { around, buildGraph, edgeKey, findNodes, type Graph, ideaId, type GraphBoard, type GraphNode, keepPlaces, layout, type LabelWish, placeLabels, type Point, thingOfNode, zoomKey } from "../store/graph";
import type { Idea } from "../store/ideas";
import type { Wiki } from "../store/wiki";
import type { RefLooks } from "../wiki/refs";
import type { Connect } from "../wiki/useConnect";
import { LinkPanel, NodePanel } from "./GraphPanel";
import "./graph.css";

type Props = {
  fs: BoardFs;
  boards: BoardRef[];
  wiki: Wiki | null;
  /** The ideas still open. */
  ideas: readonly Idea[];
  looks: RefLooks | null;
  connect: Connect | null;
  /** What was open when the graph came: it starts picked. */
  start: Thing | null;
  onOpen: (node: GraphNode) => void;
  /** Asks what `from` is to be joined to. */
  onConnect: (from: Thing) => void;
  /** Joins two, in whichever way they can be. */
  onJoin: (a: Thing, b: Thing) => void;
  arrows: Arrows;
  onClose: () => void;
  /** The line at the foot of the window. */
  children?: ReactNode;
};

/** A graph with more dots than this is placed in a worker. */
const BIG = 400;
/** More cards than this and they start hidden. */
export const MANY_CARDS = 150;
type View = { x: number; y: number; k: number };
/** The panel's width with its margins. */
const PANEL = 296;
/** The longer side of a card's picture. */
const PICTURE = 56;
// Where the dots were when the graph was last shown, so it looks the same when it comes back. `shape`: what was shown.
let last: { shape: string; at: Map<string, Point>; ideas: readonly Idea[] } | null = null;

async function readBoards(fs: BoardFs, boards: BoardRef[]): Promise<{ read: GraphBoard[]; cards: number }> {
  let cards = 0;
  const read = await Promise.all(
    boards.map(async (b) => {
      const json = await fs.readText(`${b.id}/board.json`).catch(() => null);
      let files: string[] = [];
      try {
        files = (JSON.parse(json ?? "") as { nodes: { type?: string; file?: unknown }[] }).nodes.flatMap((n) => (n.type === "media" && typeof n.file === "string" ? [n.file] : []));
      } catch {
        files = [];
      }
      cards += files.length;
      // Each card's md, for its source address; a sound has none worth joining by.
      const md = await Promise.all(files.filter((f) => kindOf(f) !== "Audio").map(async (f) => [f, await fs.readText(`${b.id}/${f.endsWith(".md") ? f : `${f}.md`}`).catch(() => null)] as const));
      return { name: b.id, json, md: new Map(md.filter((m): m is [string, string] => m[1] !== null)) };
    }),
  );
  return { read, cards };
}

const nearLine = (p: Point, q: Point, x: number, y: number) => {
  const len = (q.x - p.x) ** 2 + (q.y - p.y) ** 2 || 1;
  const t = Math.min(1, Math.max(0, ((x - p.x) * (q.x - p.x) + (y - p.y) * (q.y - p.y)) / len));
  return Math.hypot(p.x + t * (q.x - p.x) - x, p.y + t * (q.y - p.y) - y);
};
/** How far a point is from a bowed line, taken as short straight pieces. */
const nearCurve = (p: Point, q: Point, bow: number, x: number, y: number) => {
  const [cx, cy] = bend(p, q, bow);
  const on = (t: number) => ({ x: (1 - t) ** 2 * p.x + 2 * t * (1 - t) * cx + t * t * q.x, y: (1 - t) ** 2 * p.y + 2 * t * (1 - t) * cy + t * t * q.y });
  return Math.min(...[...Array(16).keys()].map((i) => nearLine(on(i / 16), on((i + 1) / 16), x, y)));
};
/** The control point of a line that bows `bow` px to its side. */
const bend = (p: Point, q: Point, bow: number): [number, number] => {
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  return [(p.x + q.x) / 2 - ((q.y - p.y) / len) * bow, (p.y + q.y) / 2 + ((q.x - p.x) / len) * bow];
};
const plainOf = (i: Idea) => plain(splitIdea(i.text).words || i.text);
const fontOf = (n: GraphNode) => `${n.kind === "board" ? "600 12.5px" : "11.5px"} -apple-system, BlinkMacSystemFont, sans-serif`;
let ruler: CanvasRenderingContext2D | null = null;
/** A canvas that only measures text. */
const measure = () => (ruler ??= document.createElement("canvas").getContext("2d")!);
/** A color token (tokens.css), for the canvas to draw with. */
const ink = (token: string) => getComputedStyle(document.documentElement).getPropertyValue(token).trim();
let inks: ReturnType<typeof readInks> | null = null;
const readInks = () => ({
  board: ink("--fg"), page: ink("--blue"), card: ink("--graph-card"), idea: ink("--sticky-yellow"),
  blue: ink("--blue"), red: ink("--red"), ground: ink("--canvas"), pointed: ink("--fg-2"),
  line: ink("--graph-line"), line2: ink("--graph-line-2"), line3: ink("--graph-line-3"), name: ink("--graph-name"), words: ink("--fg"),
});

export function GraphView({ fs, boards, wiki, ideas, looks, connect, start, onOpen, onConnect, onJoin, arrows, onClose, children }: Props) {
  const [data, setData] = useState<{ read: GraphBoard[]; cards: number } | null>(null);
  useEffect(() => {
    let live = true;
    void readBoards(fs, boards).then((d) => live && setData(d), (e: unknown) => console.error("could not read the boards for the graph", e));
    return () => {
      live = false;
    };
  }, [fs, boards, arrows.n]);

  const [asked, setAsked] = useState<{ cards?: boolean; pages: boolean; ideas: boolean; archive: boolean }>({ pages: true, ideas: true, archive: false });
  const cards = asked.cards ?? (data ? data.cards <= MANY_CARDS : false);
  const whole = useMemo(() => (data ? buildGraph(data.read, wiki, { cards, pages: asked.pages, archive: asked.archive }, asked.ideas ? ideas : []) : null), [data, wiki, cards, asked, ideas]);
  // Only what is near one dot, when asked for.
  const [nearTo, setNearTo] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ node: string } | { edge: [string, string] } | null>(start ? { node: thingKey(start) } : null);
  const fitted = useRef<string | null | undefined>(undefined);
  // An idea is known by its line, so one that was joined here has another id: what is picked, near and placed goes with it.
  const [ideasWere, setIdeasWere] = useState(ideas);
  if (ideasWere !== ideas) {
    setIdeasWere(ideas);
    const ids = new Map<string, string | null>();
    for (const i of ideasWere) {
      const now = connect?.ideaNow(i);
      if (now !== undefined && (now === null || ideaId(now) !== ideaId(i))) ids.set(ideaId(i), now && ideaId(now));
    }
    const to = (id: string) => (ids.has(id) ? ids.get(id)! : id);
    if (ids.size > 0) {
      const next = picked && ("node" in picked ? [picked.node] : picked.edge).map(to);
      if (picked) setPicked(next!.includes(null as never) ? null : "node" in picked ? { node: next![0] } : { edge: [next![0], next![1]] });
      if (last?.ideas === ideasWere) {
        const shape = nearTo !== null && last.shape.endsWith(nearTo) ? last.shape.slice(0, -nearTo.length) + to(nearTo) : last.shape;
        last = { shape, ideas, at: new Map([...last.at].flatMap(([id, p]) => (to(id) === null ? [] : [[to(id), p] as const]))) };
      }
      if (nearTo !== null) {
        if (fitted.current === nearTo) fitted.current = to(nearTo);
        setNearTo(to(nearTo));
      }
    }
  }
  const graph = useMemo(() => (whole && nearTo !== null && whole.nodes.some((n) => n.id === nearTo) ? around(whole, nearTo) : whole), [whole, nearTo]);
  const shape = `${cards} ${asked.pages} ${asked.ideas} ${asked.archive} ${nearTo}`;

  // The card pictures: each is drawn once it has loaded.
  const pictures = useRef(new Map<string, HTMLImageElement>());
  const [, setLoaded] = useState(0);
  const [seenLooks, setSeenLooks] = useState(0);
  useEffect(() => looks?.on(() => setSeenLooks((n) => n + 1)), [looks]);
  const pictureOf = (n: GraphNode): { img: HTMLImageElement; w: number; h: number } | null => {
    if (n.kind !== "card" || !graph || graph.nodes.length > BIG) return null;
    const look = looks?.look(n.board!, n.file!);
    if (look?.state !== "ok" || !look.card.src) return null;
    let img = pictures.current.get(look.card.src);
    if (!img) {
      img = new Image();
      img.onload = () => setLoaded((c) => c + 1);
      img.src = look.card.src;
      pictures.current.set(look.card.src, img);
    }
    if (!img.complete || img.naturalWidth === 0) return null;
    const by = PICTURE / Math.max(img.naturalWidth, img.naturalHeight);
    return { img, w: Math.max(14, img.naturalWidth * by), h: Math.max(14, img.naturalHeight * by) };
  };
  const radius = (n: GraphNode) => {
    const p = pictureOf(n);
    return p ? Math.max(p.w, p.h) / 2 : (n.kind === "card" ? 3.5 : n.kind === "board" ? 8 : 5) + Math.min(9, Math.sqrt(n.links));
  };
  // A big graph is placed in a worker so that the window keeps answering; a small one at once.
  const [placed, setPlaced] = useState<{ graph: Graph; at: Map<string, Point> } | null>(null);
  useEffect(() => {
    if (!graph) return;
    // After an edit everything stays where it is; only another choice of what to show is placed anew.
    const kept = last?.shape === shape ? keepPlaces(graph, last.at) : null;
    if (kept) {
      setPlaced({ graph, at: kept });
      return;
    }
    const steps = graph.nodes.length > 1500 ? 80 : graph.nodes.length > 800 ? 100 : 300;
    if (graph.nodes.length <= BIG || typeof Worker === "undefined") {
      setPlaced({ graph, at: layout(graph, steps) });
      return;
    }
    const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<[string, Point][]>) => setPlaced({ graph, at: new Map(e.data) });
    worker.onerror = () => setPlaced({ graph, at: layout(graph, steps) });
    worker.postMessage({ graph, steps });
    return () => worker.terminate();
  }, [graph]);
  const ready = !!graph && placed?.graph === graph;
  const at = useMemo(() => (ready ? placed!.at : new Map<string, Point>()), [ready, placed]);
  if (ready) last = { shape, at, ideas };
  const near = useMemo(() => {
    const out = new Map<string, Set<string>>();
    for (const [a, b] of graph?.edges ?? []) {
      out.set(a, (out.get(a) ?? new Set()).add(b));
      out.set(b, (out.get(b) ?? new Set()).add(a));
    }
    return out;
  }, [graph]);

  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = canvas.current!;
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  // What is picked: a dot, or a link by its two ends.
  const byId = useMemo(() => new Map(graph?.nodes.map((n) => [n.id, n]) ?? []), [graph]);
  const pickedNode = picked && "node" in picked ? byId.get(picked.node) : undefined;
  const pickedEdge = picked && "edge" in picked && graph?.why.has(edgeKey(...picked.edge)) && byId.has(picked.edge[0]) && byId.has(picked.edge[1]) ? picked.edge : undefined;
  // An idea whose links changed has another line, so another id: it stays picked.
  const wasIdea = useRef<Idea | null>(null);
  if (pickedNode) wasIdea.current = pickedNode.idea ?? null;
  useEffect(() => {
    if (!graph || pickedNode || !picked || !("node" in picked) || !wasIdea.current) return;
    const was = wasIdea.current;
    const now = graph.nodes.find((n) => n.idea && n.idea.date === was.date && plainOf(n.idea) === plainOf(was));
    if (now) {
      if (nearTo === picked.node) setNearTo(now.id);
      setPicked({ node: now.id });
    }
  }, [graph]);
  /** The width that is not under the panel. */
  const room = size.w - (pickedNode || pickedEdge ? PANEL : 0);
  const fit = () => {
    const spots = [...at.values()];
    if (spots.length === 0 || size.w === 0) return;
    const [x0, x1] = [Math.min(...spots.map((p) => p.x)), Math.max(...spots.map((p) => p.x))];
    const [y0, y1] = [Math.min(...spots.map((p) => p.y)), Math.max(...spots.map((p) => p.y))];
    const w = room;
    const k = Math.min(1.4, (w - 170) / Math.max(1, x1 - x0), (size.h - 150) / Math.max(1, y1 - y0));
    setView({ k, x: w / 2 - ((x0 + x1) / 2) * k, y: size.h / 2 + 20 - ((y0 + y1) / 2) * k });
  };
  // Fitted when the first layout is there and when Near comes or goes; a switch (Cards, Pages) keeps where the user is looking.
  useEffect(() => {
    if (fitted.current === nearTo || at.size === 0 || size.w === 0) return;
    fitted.current = nearTo;
    fit();
  }, [at, size.w, nearTo]);

  const [query, setQuery] = useState("");
  const found = useMemo(() => (graph ? findNodes(graph, query) : []), [graph, query]);
  const [hit, setHit] = useState(0);
  useEffect(() => setHit(0), [query]);
  const current = found[Math.min(hit, found.length - 1)];
  const [over, setOver] = useState<string | null>(null);
  const centre = (id: string) => {
    const p = at.get(id);
    const w = size.w - PANEL;
    if (p) setView((v) => ({ k: Math.max(v.k, 0.9), x: w / 2 - p.x * Math.max(v.k, 0.9), y: size.h / 2 - p.y * Math.max(v.k, 0.9) }));
  };
  /** Picks a dot; one that is out of sight comes into view. */
  const pick = (id: string) => {
    setPicked({ node: id });
    const p = at.get(id);
    if (!p) return;
    const [x, y] = [p.x * view.k + view.x, p.y * view.k + view.y];
    if (x < 40 || y < 70 || x > size.w - PANEL - 40 || y > size.h - 60) centre(id);
  };

  // The link being drawn from a dot.
  const [link, setLink] = useState<{ from: string; x: number; y: number; from0: Point; moved: boolean } | null>(null);
  // What is lit: the dot pointed at or found, with its neighbors, and every match.
  // While a link is drawn, what it cannot join is dimmed instead.
  const lit = link ? null : (over ?? current?.id ?? null);
  const drawing = link?.from ?? null;
  const joinable = useMemo(() => {
    const from = drawing === null ? undefined : byId.get(drawing);
    return from ? new Set([from.id, ...[...byId.values()].filter((n) => typeof bondOf(thingOfNode(from), thingOfNode(n), wiki) === "string").map((n) => n.id)]) : null;
  }, [drawing, byId, wiki]);
  // What is picked is lit too, but dims nothing: the rest stays readable.
  const bright = (link ? (over ?? link.from) : lit) ?? pickedNode?.id ?? null;
  const matches = useMemo(() => new Set(found.map((n) => n.id)), [found]);
  const on = useMemo(() => (id: string) => (joinable ? joinable.has(id) : (!lit && matches.size === 0) || id === lit || matches.has(id) || (lit !== null && !!near.get(lit)?.has(id))), [lit, matches, near, joinable]);
  const scale = Math.min(1.4, Math.max(0.6, view.k));

  // Names, the most wanted first; one that would run into another name or a dot goes elsewhere or waits until
  // it is pointed at. What is dimmed has no name. Placed for a view panned to 0,0, so a pan does not place them
  // again: only a zoom, a new dot lit, or a new graph does.
  const names = useMemo(() => {
    if (!graph || !ready) return new Map<string, { text: string; at: { x: number; y: number }; bold: boolean; card: boolean }>();
    const ctx = measure();
    const finding = lit !== null || matches.size > 0;
    const rank = (n: GraphNode) => (n.id === bright ? 0 : bright !== null && near.get(bright)?.has(n.id) ? (n.kind === "card" ? 3 : 1) : n.kind === "board" ? 1 : matches.has(n.id) ? 2 : 4);
    const named = graph.nodes
      .filter((n) => on(n.id) && (n.kind === "board" || finding || n.id === bright || (bright !== null && !!near.get(bright)?.has(n.id)) || (n.kind !== "card" && (view.k >= 0.8 || graph.nodes.length <= 160))))
      .sort((a, b) => rank(a) - rank(b) || b.links - a.links);
    const dots = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const n of graph.nodes) {
      const p = at.get(n.id)!;
      const r = radius(n) * scale;
      dots.set(n.id, { x: p.x * view.k - r, y: p.y * view.k - r, w: r * 2, h: r * 2 });
    }
    // The handle beside what is picked or pointed at needs its room too.
    const held = bright === null ? undefined : dots.get(bright);
    if (held) dots.set("handle", { x: held.x + held.w + 3, y: held.y + held.h / 2 - 12, w: 24, h: 24 });
    const texts = new Map<string, string>();
    const wishes: LabelWish[] = named.map((n) => {
      const p = at.get(n.id)!;
      ctx.font = fontOf(n);
      const text = n.label.length > 26 ? `${n.label.slice(0, 13)}…${n.label.slice(-12)}` : n.label;
      texts.set(n.id, text);
      return { id: n.id, x: p.x * view.k, y: p.y * view.k, r: radius(n) * scale, w: ctx.measureText(text).width, h: 14, must: rank(n) <= 1, wanted: rank(n) <= 3 };
    });
    const spots = placeLabels(dots, wishes, 8 - view.x);
    return new Map([...spots].map(([id, at]) => {
      const n = graph.nodes.find((x) => x.id === id)!;
      return [id, { text: texts.get(id)!, at, bold: n.kind === "board", card: n.kind === "card" }] as const;
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, ready, at, view.k, lit, bright, matches, near, on, seenLooks]);

  /** With something picked, what it is not joined to steps back, still readable. */
  const aside = (id: string) => bright !== null && lit === null && !link && matches.size === 0 && id !== bright && !near.get(bright)?.has(id);
  // A line that would run through a dot it does not join goes around it, or it reads as two links.
  const bows = useMemo(() => {
    const out = new Map<string, number>();
    if (!graph || !ready || graph.nodes.length > BIG) return out;
    const on = (id: string) => ({ x: at.get(id)!.x * view.k, y: at.get(id)!.y * view.k });
    const dots = graph.nodes.map((n) => ({ id: n.id, ...on(n.id), r: radius(n) * scale + 10 }));
    for (const [a, b] of graph.edges) {
      // Lines into the pages from outside are few, and each says something; between pages there are too many to bend.
      const crosses = (byId.get(a)?.kind === "page") !== (byId.get(b)?.kind === "page");
      if (!crosses && a !== bright && b !== bright && !(pickedEdge && edgeKey(a, b) === edgeKey(...pickedEdge))) continue;
      const [p, q] = [on(a), on(b)];
      const others = dots.filter((d) => d.id !== a && d.id !== b);
      const hits = (bow: number) => {
        const [cx, cy] = bend(p, q, bow);
        let n = 0;
        for (const d of others) {
          for (let i = 1; i < 24; i++) {
            const t = i / 24;
            const [x, y] = [(1 - t) ** 2 * p.x + 2 * t * (1 - t) * cx + t * t * q.x, (1 - t) ** 2 * p.y + 2 * t * (1 - t) * cy + t * t * q.y];
            if (Math.hypot(x - d.x, y - d.y) < d.r) {
              n++;
              break;
            }
          }
        }
        return n;
      };
      const tries = [0, 36, -36, 64, -64, 100, -100, 140, -140].map((bow) => ({ bow, n: hits(bow) }));
      const best = tries.find((t) => t.n === 0) ?? tries.reduce((x, y) => (y.n < x.n ? y : x));
      if (best.bow !== 0) out.set(edgeKey(a, b), best.bow);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, ready, at, view.k, bright, pickedEdge?.join(), seenLooks]);

  const [dragging, setDragging] = useState(false);
  const [overEdge, setOverEdge] = useState<[string, string] | null>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !graph || !ready) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = size.w * dpr;
    el.height = size.h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const c = (inks ??= readInks());
    const to = (id: string) => {
      const p = at.get(id)!;
      return { x: p.x * view.k + view.x, y: p.y * view.k + view.y };
    };
    const seen = (x: number, y: number, pad = 40) => x > -pad && y > -pad && x < size.w + pad && y < size.h + pad;
    for (const [a, b] of graph.edges) {
      const [p, q] = [to(a), to(b)];
      // Off screen at both ends: nothing to draw (a line across the view has an end near it only rarely; kept cheap).
      if (!seen(p.x, p.y, 400) && !seen(q.x, q.y, 400)) continue;
      const strong = !link && bright !== null && (a === bright || b === bright);
      const own = (e: readonly string[] | null | undefined) => !!e && edgeKey(a, b) === edgeKey(e[0], e[1]);
      const chosen = own(pickedEdge);
      ctx.strokeStyle = chosen ? c.blue : own(overEdge) ? c.pointed : strong ? c.blue : lit || matches.size ? c.line3 : bright ? c.line2 : c.line;
      ctx.lineWidth = chosen ? 2.5 : own(overEdge) ? 2 : strong ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      const bow = bows.get(edgeKey(a, b));
      if (bow) ctx.quadraticCurveTo(...bend(p, q, bow), q.x, q.y);
      else ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    // Boards last, so that no card's dot lies over one.
    const inOrder = [...graph.nodes.filter((n) => n.kind !== "board"), ...graph.nodes.filter((n) => n.kind === "board")];
    for (const n of inOrder) {
      const p = to(n.id);
      if (!seen(p.x, p.y)) continue;
      const r = radius(n) * scale;
      // A gap around a dot that a lit line passes: a line that ends at it runs up to it.
      const joined = bright === null || n.id === bright || !!near.get(bright)?.has(n.id);
      ctx.globalAlpha = 1;
      ctx.fillStyle = c.ground;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
      if (!joined && !pictureOf(n)) ctx.fill();
      ctx.globalAlpha = !on(n.id) ? 0.22 : aside(n.id) ? 0.5 : 1;
      ctx.fillStyle = c[n.kind];
      const pic = pictureOf(n);
      const ring = n.id === current?.id || n.id === over || n.id === pickedNode?.id || pickedEdge?.includes(n.id);
      if (pic) {
        const [w, h] = [pic.w * scale, pic.h * scale];
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(p.x - w / 2, p.y - h / 2, w, h, 4);
        ctx.clip();
        ctx.drawImage(pic.img, p.x - w / 2, p.y - h / 2, w, h);
        ctx.restore();
        if (ring) {
          ctx.strokeStyle = c.blue;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(p.x - w / 2 - 4, p.y - h / 2 - 4, w + 8, h + 8, 7);
          ctx.stroke();
        }
        continue;
      }
      ctx.beginPath();
      if (n.kind === "board") ctx.roundRect(p.x - r, p.y - r, r * 2, r * 2, 3);
      else ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (ring) {
        ctx.strokeStyle = c.blue;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.globalAlpha = 1;
    for (const [id, l] of names) {
      const [x, y] = [l.at.x + view.x, l.at.y + view.y];
      if (!seen(x, y, 200)) continue;
      ctx.font = `${l.bold ? "600 12.5px" : "11.5px"} -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = c.ground;
      ctx.strokeText(l.text, x, y);
      ctx.fillStyle = aside(id) ? c.card : l.card ? c.name : c.words;
      ctx.fillText(l.text, x, y);
    }
    if (link) {
      // The line being drawn, to the pointer or to the dot it would join.
      const p = to(link.from);
      const q = over && over !== link.from ? to(over) : link;
      ctx.strokeStyle = over && over !== link.from && !joinable?.has(over) ? c.red : c.blue;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });

  // The handle links are drawn from: beside the dot pointed at, else the picked one.
  const handleOf = link?.from ?? over ?? pickedNode?.id ?? null;
  const handle = (() => {
    const n = handleOf === null || dragging ? undefined : byId.get(handleOf);
    const p = n && at.get(n.id);
    if (!n || !p) return null;
    return { id: n.id, x: p.x * view.k + view.x + radius(n) * scale + 15, y: p.y * view.k + view.y };
  })();
  const onHandle = (x: number, y: number) => handle !== null && x > handle.x - 24 && x < handle.x + 14 && Math.abs(y - handle.y) < 14;

  // The dot under the pointer, topmost first.
  const nodeAt = (x: number, y: number): GraphNode | undefined => {
    if (!ready) return undefined;
    for (let i = (graph?.nodes.length ?? 0) - 1; i >= 0; i--) {
      const n = graph!.nodes[i];
      const p = at.get(n.id)!;
      if (Math.hypot(p.x * view.k + view.x - x, p.y * view.k + view.y - y) <= radius(n) * scale + 4) return n;
    }
    return undefined;
  };
  /** The link under the pointer: the nearest within a few pixels. */
  const edgeAt = (x: number, y: number): [string, string] | null => {
    if (!ready) return null;
    let best: { e: [string, string]; d: number } | null = null;
    for (const e of graph!.edges) {
      const [p, q] = e.map((id) => ({ x: at.get(id)!.x * view.k + view.x, y: at.get(id)!.y * view.k + view.y }));
      const bow = bows.get(edgeKey(...e));
      const d = bow ? nearCurve(p, q, bow, x, y) : nearLine(p, q, x, y);
      if (d < 6 && (!best || d < best.d)) best = { e, d };
    }
    return best?.e ?? null;
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** The dot the last Enter in the field went to, until something else is typed. */
  const shown = useRef<string | null>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean; node: string | null } | null>(null);
  const pressed = useRef<{ id: string; at: number } | null>(null);
  // Leaving the canvas for the handle beside a dot must not put the handle out before it is reached.
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(leaving.current), []);
  const open = (id: string) => {
    const n = byId.get(id);
    if (n) onOpen(n);
  };
  const cut = () => {
    if (!pickedEdge || !connect) return;
    const [a, b] = pickedEdge.map((id) => thingOfNode(byId.get(id)!));
    if (a.kind === "card" && b.kind === "card") void arrows.cut(a.board, a.file, b.file);
    else void connect.part(a, b);
  };
  const letGo = (e: { button: number; clientX: number; clientY: number }) => {
    if (e.button !== 0) return;
    const l = link;
    setLink(null);
    if (!l || !connect) return;
    const p = local(e);
    const n = l.moved ? nodeAt(p.x, p.y) : undefined;
    const from = thingOfNode(byId.get(l.from)!);
    if (n?.id === l.from) return;
    if (n) {
      setPicked({ node: l.from });
      onJoin(from, thingOfNode(n));
    } else onConnect(from);
  };

  // Ends a press on the canvas. WebKit sends no pointerup while it sees a button down (a fast second press),
  // only a mouseup, so both end it; the second of the two finds nothing to end.
  const release = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (!d || d.moved) return;
    const p = local(e);
    const n = nodeAt(p.x, p.y);
    e.currentTarget.focus({ preventScroll: true });
    const twice = n && pressed.current?.id === n.id && e.timeStamp - pressed.current.at < 400;
    pressed.current = n ? { id: n.id, at: e.timeStamp } : null;
    if (twice) return open(n.id);
    const edge = n ? null : edgeAt(p.x, p.y);
    setPicked(n ? { node: n.id } : edge ? { edge } : null);
  };

  // Two fingers pan; a pinch or ⌘ with scroll zooms about the pointer (as on a board).
  useEffect(() => {
    const el = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x, y } = local(e);
      setView((v) => {
        if (!e.ctrlKey && !e.metaKey) return { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY };
        const k = Math.min(4, Math.max(0.08, v.k * Math.exp(-e.deltaY * 0.01)));
        return { k, x: x - ((x - v.x) / v.k) * k, y: y - ((y - v.y) / v.k) * k };
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // ⌘= / ⌘- / ⌘0 zoom the graph, as they zoom a board; the board behind takes none of them.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const z = zoomKey(e);
      if (!z || e.defaultPrevented) return;
      e.preventDefault();
      setView((v) => {
        const k = z === "actual" ? 1 : Math.min(4, Math.max(0.08, v.k * (z === "in" ? 1.2 : 1 / 1.2)));
        const [cx, cy] = [size.w / 2, size.h / 2];
        return { k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k };
      });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [size.w, size.h]);

  const find = useRef<HTMLInputElement>(null);
  useEffect(() => find.current?.focus(), []);
  // A panel that goes takes the focused button with it; the keys still belong to the graph.
  const panelOf = pickedNode?.id ?? pickedEdge?.join(" ") ?? null;
  useEffect(() => {
    if (document.activeElement === document.body) canvas.current?.focus({ preventScroll: true });
  }, [panelOf]);
  const count = (kind: GraphNode["kind"]) => graph?.nodes.filter((n) => n.kind === kind).length ?? 0;

  return (
    <section
      className="gv"
      aria-label="Graph"
      onKeyDown={(e) => {
        const typing = e.target instanceof HTMLInputElement;
        if (!typing && (e.key === "Backspace" || e.key === "Delete") && pickedEdge) {
          e.preventDefault();
          e.stopPropagation();
          cut();
          return;
        }
        if (e.key === "Enter" && e.target === canvas.current && pickedNode) {
          e.preventDefault();
          open(pickedNode.id);
          return;
        }
        if (e.key !== "Escape") return;
        // Esc while a Korean syllable is being typed only ends the syllable.
        if (isComposingKey(e.nativeEvent)) return;
        e.preventDefault();
        e.stopPropagation();
        if (link) setLink(null);
        else if (query) setQuery("");
        else if (nearTo !== null) setNearTo(null);
        else if (pickedNode || pickedEdge) setPicked(null);
        else onClose();
      }}
    >
      {/* Focusable, so that Esc still closes the graph after a press on it. */}
      <canvas
        ref={canvas}
        tabIndex={-1}
        className={dragging ? "is-drag" : over || overEdge ? "is-over" : undefined}
        role="img"
        data-view={`${Math.round(view.x)},${Math.round(view.y)},${view.k.toFixed(2)}`}
        aria-label={graph ? `${count("board")} boards, ${count("page")} pages, ${count("card")} cards, ${count("idea")} ideas, ${graph.edges.length} links` : "Reading your boards"}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          // A pointer the system has already taken back cannot be captured; the drag simply goes without.
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* nothing to capture */
          }
          const p = local(e);
          drag.current = { ...p, moved: false, node: nodeAt(p.x, p.y)?.id ?? null };
        }}
        onPointerMove={(e) => {
          const p = local(e);
          const d = drag.current;
          if (!d) {
            clearTimeout(leaving.current);
            const n = nodeAt(p.x, p.y)?.id ?? null;
            // Between a dot and its handle the dot stays lit.
            if (n === null && over !== null && onHandle(p.x, p.y)) return;
            setOver(n);
            setOverEdge(n === null ? edgeAt(p.x, p.y) : null);
            return;
          }
          if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 4) return;
          const [dx, dy] = [p.x - d.x, p.y - d.y];
          drag.current = { ...d, x: p.x, y: p.y, moved: true };
          setDragging(true);
          if (d.node === null) return setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
          const id = d.node;
          setPlaced((was) => {
            const from = was?.at.get(id);
            return was && from ? { ...was, at: new Map(was.at).set(id, { x: from.x + dx / view.k, y: from.y + dy / view.k }) } : was;
          });
        }}
        onPointerUp={release}
        onMouseUp={release}
        onPointerCancel={() => {
          // The system took the pointer (a gesture, a window change): the drag ends, nothing is opened.
          drag.current = null;
          setDragging(false);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerLeave={() => {
          setOverEdge(null);
          leaving.current = setTimeout(() => setOver(null), 120);
        }}
      />
      {handle && connect && (
        <button
          type="button"
          className={link ? "gv-handle is-on" : "gv-handle"}
          style={{ left: handle.x, top: handle.y }}
          aria-label={`Connect ${byId.get(handle.id)!.label}`}
          title="Drag to what it connects to"
          onPointerEnter={() => {
            clearTimeout(leaving.current);
            if (!link) setOver(handle.id);
          }}
          onPointerLeave={() => {
            if (!link) leaving.current = setTimeout(() => setOver(null), 120);
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setLink({ from: handle.id, ...local(e), from0: local(e), moved: false });
          }}
          onPointerMove={(e) => {
            if (!link) return;
            const p = local(e);
            const n = nodeAt(p.x, p.y)?.id ?? null;
            setOver(n);
            setLink({ ...link, ...p, moved: link.moved || Math.hypot(p.x - link.from0.x, p.y - link.from0.y) > 3 });
          }}
          onPointerUp={letGo}
          // Not on pointerdown: that would keep the mouseup away too.
          onMouseDown={(e) => e.preventDefault()}
          onMouseUp={letGo}
          onPointerCancel={() => setLink(null)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            onConnect(thingOfNode(byId.get(handle.id)!));
          }}
        >
          <Icon name="plus" />
        </button>
      )}
      {pickedNode && graph && (
        <NodePanel
          key={pickedNode.id}
          node={pickedNode}
          graph={graph}
          wiki={wiki}
          connect={connect}
          looks={looks}
          near={nearTo === pickedNode.id}
          onNear={() => setNearTo(nearTo === pickedNode.id ? null : pickedNode.id)}
          onOpen={() => onOpen(pickedNode)}
          onConnect={() => onConnect(thingOfNode(pickedNode))}
          onPick={pick}
          onClose={() => setPicked(null)}
        />
      )}
      {pickedEdge && graph && <LinkPanel a={byId.get(pickedEdge[0])!} b={byId.get(pickedEdge[1])!} graph={graph} wiki={wiki} connect={connect} onPick={pick} onClose={() => setPicked(null)} onCut={cut} />}
      <div className="gv-top">
        <h2 className="sr-only">Graph</h2>
        <label className="gv-find">
          <Icon name="search" />
          <input
            ref={find}
            type="text"
            aria-label="Find in the graph"
            placeholder="Find anything here"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              shown.current = null;
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (isComposingKey(e.nativeEvent)) return;
              if (e.key === "Enter" && current) {
                e.preventDefault();
                // The first Enter shows it, the next one opens it, also when it was picked before.
                if (shown.current === current.id) return onOpen(current);
                shown.current = current.id;
                setPicked({ node: current.id });
                centre(current.id);
              } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && found.length) {
                e.preventDefault();
                const next = (Math.min(hit, found.length - 1) + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length;
                setHit(next);
                centre(found[next].id);
              }
            }}
          />
          {query && <small role="status">{found.length ? `${Math.min(hit, found.length - 1) + 1} of ${found.length}` : "None"}</small>}
        </label>
        {current && <span className="sr-only" role="status">{`${current.label}, ${current.kind}`}</span>}
        <button type="button" className="gv-btn" aria-pressed={cards} onClick={() => setAsked((a) => ({ ...a, cards: !cards }))}>
          <i className="gv-key card" />
          Cards
        </button>
        {wiki && (
          <button type="button" className="gv-btn" aria-pressed={asked.pages} onClick={() => setAsked((a) => ({ ...a, pages: !a.pages }))}>
            <i className="gv-key page" />
            Pages
          </button>
        )}
        {wiki && (
          <button type="button" className="gv-btn" aria-pressed={asked.ideas} onClick={() => setAsked((a) => ({ ...a, ideas: !a.ideas }))}>
            <i className="gv-key thought" />
            Ideas
          </button>
        )}
        {wiki && (
          <button type="button" className="gv-btn" aria-pressed={asked.archive} title="The index, the log, sources and history" onClick={() => setAsked((a) => ({ ...a, archive: !a.archive }))}>
            Archive
          </button>
        )}
        <span className="gv-space" />
        <button type="button" className="gv-btn" onClick={fit}>Fit</button>
        <button type="button" className="gv-btn" aria-label="Close the graph" title="Close the graph (Esc)" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="gv-say">
        {link && over && over !== link.from && !joinable?.has(over) ? (bondOf(thingOfNode(byId.get(link.from)!), thingOfNode(byId.get(over)!), wiki) as { no: string }).no : link?.moved ? (over && over !== link.from ? `Connect to ${byId.get(over)?.label}` : "Let go here to pick or make what it connects to") : !graph ? "Reading your boards…" : !ready ? `Placing ${graph.nodes.length.toLocaleString("en-US")} dots…` : !wiki ? "Open the wiki in the Pages tab to see its pages here." : !cards && data!.cards > MANY_CARDS ? `${data!.cards} cards are hidden. Press Cards to show them.` : ""}
      </div>
      {children}
    </section>
  );
}
