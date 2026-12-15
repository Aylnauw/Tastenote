// A page card is a link card with a picture. Its title is a `title:` line in the card's md, which the
// app keeps with the other lines it does not edit, as older builds do.

import type { Edge } from "@xyflow/react";
import { sideToward } from "../board/geometry";
import { connectEdge } from "../board/model/edit";
import { nodeRect } from "../board/model/rects";
import type { BoardNode, MediaData } from "../board/types";
import { LONG_SIDE, placeIncoming } from "../ingest/place";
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
