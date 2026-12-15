// A download that arrived: one new card with an arrow from the page card, the page's address as its
// source. On the open board it goes through the board's own state (one ⌘Z takes both back); a board
// that is not open is changed on disk the way any save is.

import type { Edge } from "@xyflow/react";
import { connectEdge } from "../board/model/edit";
import { sideToward } from "../board/geometry";
import { nodeRect } from "../board/model/rects";
import type { BoardNode } from "../board/types";
import { fitAspect, type Incoming, placeIncoming } from "../ingest/place";
import { AUDIO_AR, AUDIO_TW, today } from "../ingest/rules";
import { loadBoard, pushBoard } from "../store/boards";
import type { BoardFs } from "../store/fs";
import { stringifyMd } from "../store/md";
import { stillExtra } from "../store/still";
import type { Delivered } from "./host";
import type { Job } from "./queue";
import { isSound } from "./words";

const GAP = 72;

export const resultKind = (job: Pick<Job, "request">) => (isSound(job.request.format) ? "Audio" : "Video");

/** The note beside a file that lands outside a board, so its source is not lost. */
export const resultMd = (job: Job, now?: Date) => stringifyMd({ kind: resultKind(job), source: job.source, added: today(now) }, "");

/**
 * Adds the card to the right of the page card and joins them; `below` it when the web panel is open,
 * where there is room downwards and not across. What was selected stays selected.
 */
export function addResult(nodes: BoardNode[], edges: Edge[], job: Job, got: Delivered, fileUrl: (f: string) => string, now?: Date, below = false): Added {
  const kind = resultKind(job);
  const h = kind === "Audio" ? AUDIO_TW * AUDIO_AR : 210;
  return addBeside(nodes, edges, job.origin, { type: "file", imported: { file: got.file, size: got.bytes }, kind, source: job.source }, h, fileUrl, now, below);
}

/** A saved frame: a picture card to the right of its video, joined to it, with the video, the time and the video's source in its md. */
export function addStill(nodes: BoardNode[], edges: Edge[], still: { origin: string; file: string; bytes: number; time: number }, fileUrl: (f: string) => string, now?: Date): Added {
  const video = nodes.find((n) => n.id === still.origin);
  const source = video?.type === "media" ? video.data.source : undefined;
  const front = { kind: "Image" as const, ...(source ? { source } : {}), added: today(now), extra: stillExtra(video?.type === "media" ? video.data.file : still.file, still.time) };
  const item: Incoming = { type: "file", imported: { file: still.file, size: still.bytes }, kind: "Image", ...(source ? { source } : {}), mdText: stringifyMd(front, "") };
  const r = addBeside(nodes, edges, still.origin, item, 210, fileUrl, now, false);
  return video?.type === "media" ? level(r, video.id, video.data.ar) : r;
}

/** The still takes its video's shape and size at once and sits level with it, so the arrow runs straight, unless something is there. */
function level(r: Added, video: string, ar: number): Added {
  const shaped = r.nodes.map((n) => {
    if (n.id !== r.id || n.type !== "media") return n;
    const fitted = fitAspect(n, 1, ar);
    // The picture itself has the last word on its shape once it is loaded.
    return { ...fitted, data: { ...fitted.data, fit: true } } as BoardNode;
  });
  const [from, made] = [nodeRect(shaped, video), nodeRect(shaped, r.id)];
  const down = from.y + from.h / 2 - (made.y + made.h / 2);
  const to = { ...made, y: made.y + down };
  const taken = shaped.some((n) => {
    // The video counts too: with its side taken, the still was put above or below it.
    if (n.id === r.id || n.hidden || n.type === "frame" || n.type === "comment") return false;
    const o = nodeRect(shaped, n.id);
    return to.x < o.x + o.w && o.x < to.x + to.w && to.y < o.y + o.h && o.y < to.y + to.h;
  });
  if (taken) return { ...r, nodes: shaped };
  const nodes = shaped.map((n) => (n.id === r.id ? ({ ...n, position: { ...n.position, y: n.position.y + down } } as BoardNode) : n));
  const edges = r.edges.map((e) => (e.source === video && e.target === r.id ? { ...e, sourceHandle: sideToward(from, centre(to)), targetHandle: sideToward(to, centre(from)) } : e));
  return { nodes, edges, id: r.id };
}

type Added = { nodes: BoardNode[]; edges: Edge[]; id: string };

function addBeside(nodes: BoardNode[], edges: Edge[], from: string, item: Incoming, h: number, fileUrl: (f: string) => string, now: Date | undefined, below: boolean): Added {
  const origin = nodes.find((n) => n.id === from);
  let at = { x: 0, y: 0 };
  if (origin) {
    const r = nodeRect(nodes, from);
    at = below ? { x: r.x + r.w / 2, y: freeBelow(nodes, r, h) + h / 2 } : { x: r.x + r.w + GAP + AUDIO_TW / 2, y: r.y + h / 2 };
  } else if (nodes.length > 0) {
    const all = nodes.filter((n) => !n.parentId).map((n) => nodeRect(nodes, n.id));
    at = { x: Math.max(...all.map((r) => r.x + r.w)) + GAP + AUDIO_TW / 2, y: Math.min(...all.map((r) => r.y)) + h / 2 };
  }
  // Under the page card the place is already a free one: nothing may push it out of the column.
  const placed = placeIncoming(nodes, [item], at, { fileUrl, taken: new Set(), now, free: !(below && origin) });
  const made = placed[placed.length - 1];
  const selected = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
  const out = placed.map((n) => (n.selected === selected.has(n.id) ? n : ({ ...n, selected: selected.has(n.id) } as BoardNode)));
  if (!origin) return { nodes: out, edges, id: made.id };
  const facing = sideToward(nodeRect(out, origin.id), centre(nodeRect(out, made.id)));
  const back = sideToward(nodeRect(out, made.id), centre(nodeRect(out, origin.id)));
  return { nodes: out, edges: connectEdge(out, edges, { source: origin.id, sourceHandle: facing, target: made.id, targetHandle: back }), id: made.id };
}

/** The first height under `from`, in its column, where a card `h` high meets no other. */
function freeBelow(nodes: BoardNode[], from: { x: number; y: number; w: number; h: number }, h: number): number {
  const others = nodes.filter((n) => !n.parentId && !n.hidden && n.type !== "frame").map((n) => nodeRect(nodes, n.id));
  const x = from.x + from.w / 2 - AUDIO_TW / 2;
  // Room for the name above the card and a gap around it.
  const ROOM = 32;
  let y = from.y + from.h + GAP;
  for (;;) {
    const hit = others.find((o) => x < o.x + o.w + ROOM && o.x < x + AUDIO_TW + ROOM && y < o.y + o.h + ROOM && o.y < y + h + ROOM);
    if (!hit) return y;
    y = hit.y + hit.h + GAP;
  }
}

const centre = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** The same on a board that is not open. */
export async function addToClosedBoard(fs: BoardFs, job: Job, got: Delivered): Promise<void> {
  const loaded = await loadBoard(fs, job.board);
  const r = addResult(loaded.nodes, loaded.edges, job, got, (f) => fs.fileUrl(`${job.board}/${f}`));
  const saved = await pushBoard(fs, job.board, r.nodes, r.edges, loaded.known, loaded.base);
  if (saved.error) throw saved.error;
  if (resultKind(job) === "Video") await fs.makePreview(job.board, got.file).catch((e: unknown) => console.error("preview failed:", got.file, e));
}
