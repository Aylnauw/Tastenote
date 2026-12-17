// A page card is a link card with a picture. Its title is a `title:` line in the card's md, which the
// app keeps with the other lines it does not edit, as older builds do.

import type { Edge } from "@xyflow/react";
import { sideToward } from "../board/geometry";
import { connectEdge } from "../board/model/edit";
import { nodeRect } from "../board/model/rects";
import type { BoardNode, MediaData } from "../board/types";
import { freeSpot, LONG_SIDE, placeIncoming } from "../ingest/place";
import { mediaMd } from "../store/format";
import { parseMd, titleLine, titleOf } from "../store/md";

export { titleOf };
import { samePage } from "./address";
import { shotOf } from "./sites";

const TITLE_MAX = 300;


/** `text` with a `title:` line in its frontmatter; nothing else moves. An md that has one keeps it. */
export function withTitleLine(text: string, title: string): string {
  const clean = title.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, TITLE_MAX);
  if (!clean || titleLine(parseMd(text).front.extra)) return text;
  const line = `title: ${JSON.stringify(clean)}`;
  const m = /^(\uFEFF?---[ \t]*(\r?\n)(?:[\s\S]*?\r?\n)??)(---[ \t]*(?:\r?\n|$))/.exec(text);
  return m ? `${m[1]}${line}${m[2]}${text.slice(m[1].length)}` : `---\n${line}\n---\n${text}`;
}

/** The card's data with `title` in its md. */
export function withTitle(d: MediaData, title: string): MediaData {
  const md = mediaMd(d);
  const next = withTitleLine(md, title);
  return next === md ? d : { ...d, mdText: next };
}

const GAP = 80;

/**
 * Add to board: the card of the page at `url` with an arrow from the card the browsing started at.
 * A page already on the board gets the arrow only; `added` names the md of a card made now. The
 * arrays come back unchanged when there is nothing to do (the origin's own page, or done before).
 */
export function addPage(
  nodes: BoardNode[],
  edges: Edge[],
  originId: string,
  url: string,
  title: string,
  taken: Set<string>,
  now?: Date,
): { nodes: BoardNode[]; edges: Edge[]; added: string | null; id: string | null } {
  const pages = (n: BoardNode) => n.type === "media" && n.data.kind === "Link" && !!n.data.source && samePage(n.data.source, url);
  const origin = nodes.find((n) => n.id === originId);
  if (!origin) return { nodes, edges, added: null, id: null };
  if (pages(origin)) return { nodes, edges, added: null, id: originId };
  let out = nodes;
  let target = nodes.find(pages);
  let added: string | null = null;
  if (!target) {
    const from = nodeRect(nodes, originId);
    // Below the origin: beside the panel there is room downwards, not across. placeIncoming centres
    // the card on the point and finds the nearest open spot.
    const at = { x: from.x + from.w / 2, y: from.y + from.h + GAP + LONG_SIDE / 2 };
    const placed = placeIncoming(nodes, [{ type: "link", url }], at, { fileUrl: () => "", taken, now, free: true });
    const made = placed[placed.length - 1] as Extract<BoardNode, { type: "media" }>;
    // Its picture comes from the panel, not from loading the page again; a site with a cleaner one is asked for that.
    const { fetch: _f, ...data } = made.data;
    target = shotOf(url) ? made : { ...made, data: withTitle(data, title) };
    out = [...placed.slice(0, -1), target];
    added = data.file;
  }
  const facing = sideToward(nodeRect(out, originId), centre(nodeRect(out, target.id)));
  const back = sideToward(nodeRect(out, target.id), centre(nodeRect(out, originId)));
  const joined = connectEdge(out, edges, { source: originId, sourceHandle: facing, target: target.id, targetHandle: back });
  return { nodes: out, edges: joined, added, id: target.id };
}

const centre = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/**
 * The card of the page the panel shows: the one with its address; else, while nothing has been clicked
 * yet (`moved` false, so a redirect on the way in), the card the panel was opened from; else none.
 */
export function cardOfPage(nodes: BoardNode[], originId: string, url: string, moved: boolean): Extract<BoardNode, { type: "media" }> | null {
  const links = nodes.filter((n): n is Extract<BoardNode, { type: "media" }> => n.type === "media" && n.data.kind === "Link" && !!n.data.source);
  return links.find((n) => samePage(n.data.source!, url)) ?? (moved ? null : (links.find((n) => n.id === originId) ?? null));
}

/** A new living page of `url`, its middle at `at`, joined to the page its link was dragged out of. */
export function pageFromLink(nodes: BoardNode[], edges: Edge[], from: string, url: string, at: { x: number; y: number }, size: { w: number; h: number }, taken: Set<string>, now?: Date): { nodes: BoardNode[]; edges: Edge[]; id: string } | null {
  if (!nodes.some((n) => n.id === from)) return null;
  const out = placeIncoming(nodes, [{ type: "link", url }], at, { fileUrl: () => "", taken, now, page: () => size });
  const id = out[out.length - 1].id;
  const made = out.find((n) => n.selected)?.id ?? id;
  const a = nodeRect(out, from);
  const b = nodeRect(out, made);
  return { nodes: out, edges: connectEdge(out, edges, { source: from, sourceHandle: sideToward(a, centre(b)), target: made, targetHandle: sideToward(b, centre(a)) }), id: made };
}

/** Room above a page for its name and buttons. */
const BAR = 56;
/**
 * A living page at another size. Its top left stays, as when its corner is dragged, unless it would
 * now cover a card it did not touch before: then it goes to the nearest open spot. In a frame it stays.
 */
export function sizeLive(nodes: BoardNode[], id: string, { w, h }: { w: number; h: number }): BoardNode[] {
  const was = nodes.find((n) => n.id === id);
  if (was?.type !== "media" || !was.data.live) return nodes;
  const others = nodes.filter((n) => n.id !== id && !n.parentId && !n.hidden);
  const at = was.position;
  const hits = (w: number, h: number) =>
    others.filter((n) => {
      if (n.type === "frame") return false;
      const r = nodeRect(nodes, n.id);
      return at.x < r.x + r.w && r.x < at.x + w && at.y < r.y + r.h && r.y < at.y + h;
    });
  const before = new Set(hits(was.data.tw, was.data.tw * was.data.ar));
  let position = at;
  if (!was.parentId && hits(w, h).some((n) => !before.has(n))) {
    const spot = freeSpot(others, { x: at.x, y: at.y - BAR, w, h: h + BAR });
    position = { x: spot.x, y: spot.y + BAR };
  }
  return nodes.map((n) => (n.id === id ? ({ ...was, position, data: { ...was.data, tw: w, ar: h / w } } as BoardNode) : n));
}

/** A living video as its site's whole page, or as the video alone again, each at the size it opens. */
export function setWhole(nodes: BoardNode[], id: string, whole: boolean, size: { w: number; h: number }): BoardNode[] {
  return sizeLive(nodes, id, size).map((n) => {
    if (n.id !== id || n.type !== "media" || !n.data.live) return n;
    const { whole: _w, ...data } = n.data;
    return { ...n, data: whole ? { ...data, whole: true as const } : data };
  });
}

const LIVE_KEPT = new Set(["live", "whole", "tw", "ar"]);
/** A link card turned into its living page, or back into a picture. Its middle top stays where it is. */
export function setLive(nodes: BoardNode[], id: string, size: { w: number; h: number } | null): BoardNode[] {
  return nodes.map((n) => {
    if (n.id !== id || n.type !== "media" || n.data.kind !== "Link" || !!n.data.live === !!size) return n;
    const rest = Object.fromEntries(Object.entries(n.data).filter(([k]) => !LIVE_KEPT.has(k))) as Omit<MediaData, "live" | "whole" | "tw" | "ar">;
    const { measured: _m, ...node } = n;
    const tw = size?.w ?? LONG_SIDE;
    const data: MediaData = size ? { ...rest, tw, ar: size.h / size.w, live: true } : { ...rest, tw, ar: 3 / 4, ...(rest.src ? { fit: true as const } : { fetch: true as const }) };
    return { ...node, position: { x: n.position.x + (n.data.tw - tw) / 2, y: n.position.y }, data };
  });
}
