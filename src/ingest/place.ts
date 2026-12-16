import type { XYPosition } from "@xyflow/react";
import type { BoardNode, MediaData, MemoData } from "../board/types";
import { makeMemo } from "../board/model/edit";
import { reparent } from "../board/model/frames";
import { nodeRect } from "../board/model/rects";
import { deselect } from "../board/model/selection";
import { newId } from "../board/model/ids";
import { frontValues, parseMd } from "../store/format";
import type { Imported } from "../store/fs";
import { textBoxSize } from "./textBox";
import { AUDIO_AR, AUDIO_TW, kindOf, linkMdName, today } from "./rules";

/**
 * `mdText`: the item's md as already on disk (an inbox item's md); its values and lines are kept.
 * A link with `file` already has its md in the board under that name.
 */
export type Incoming =
  | { type: "file"; imported: Imported; kind: MediaData["kind"]; source?: string; mdText?: string }
  | { type: "link"; url: string; file?: string; mdText?: string }
  | { type: "text"; text: string };

/** Card values from an md on disk, so saving writes it back as it is. */
function fromMd(text: string | undefined): Partial<MediaData> {
  if (text === undefined) return {};
  const { front, body } = parseMd(text);
  return { mdText: text, ...(front.verdict && { verdict: front.verdict }), ...frontValues(front, body) };
}

/** What a card can play: a video or sound card whose file is one. */
const playable = (kind: MediaData["kind"], file: string, url: (f: string) => string) =>
  (kind === "Video" || kind === "Audio") && kindOf(file) === kind ? { play: url(file) } : {};

/** A new card's long side; its first placeholder is 280×210. */
export const LONG_SIDE = 280;
const TW = LONG_SIDE;
const AR = 3 / 4;
const STEP = 24;

/**
 * Adds one card per item, centred on `at` and stepped 24px right and down.
 * Clears the old selection and selects only the new nodes. A card dropped on a frame joins it.
 * Image cards show the file; Video, PSD, AI and Link cards start as the grey placeholder (src "").
 */
export function placeIncoming(
  nodes: BoardNode[],
  items: Incoming[],
  at: XYPosition,
  opts: { fileUrl(f: string): string; taken: Set<string>; now?: Date; free?: boolean | "nudge"; /** A new link is its living page, this big; without it, a picture of the page. */ page?(url: string): { w: number; h: number } },
): BoardNode[] {
  const added = today(opts.now);
  let out: BoardNode[] = deselect(nodes);
  // A new card's md is on disk only after autosave, so the cards' own names count too.
  const taken = new Set(opts.taken);
  for (const n of nodes) if (n.type === "media" && n.data.file) taken.add(n.data.file);
  items.forEach((item, i) => {
    const c = { x: at.x + i * STEP, y: at.y + i * STEP };
    let node: BoardNode;
    if (item.type === "text") {
      const { w, h } = textBoxSize(item.text);
      const box = makeMemo(c, out, undefined, "text", item.text);
      const { fresh: _f, ...rest } = box.data as MemoData;
      node = { ...box, position: { x: c.x - w / 2, y: c.y - h / 2 }, width: w, height: h, data: rest } as BoardNode;
    } else {
      let data: MediaData;
      if (item.type === "file") {
        const { file, size } = item.imported;
        data = {
          kind: item.kind,
          name: file,
          file,
          src: item.kind === "Image" ? opts.fileUrl(file) : "",
          added,
          tw: TW,
          ar: AR,
          bytes: size,
          fit: true,
          verdict: null,
          ...playable(item.kind, file, opts.fileUrl),
          ...fromMd(item.mdText),
          ...(item.source ? { source: item.source } : {}),
        };
        if (item.kind === "Audio") {
          const { fit: _f, ...fixed } = data;
          data = { ...fixed, tw: AUDIO_TW, ar: AUDIO_AR };
        }
      } else {
        const file = item.file ?? linkMdName(item.url, taken);
        taken.add(file);
        data = {
          kind: "Link",
          name: file.replace(/\.md$/, ""),
          file,
          src: "",
          added,
          tw: TW,
          ar: AR,
          verdict: null,
          ...fromMd(item.mdText),
          ...(item.url ? { source: item.url } : {}),
          // Pasted or dropped now (an md from disk or the Inbox contacts nothing).
          ...(item.file === undefined && item.mdText === undefined ? { fetch: true as const } : {}),
        };
        if (data.fetch && opts.page) {
          const { w, h } = opts.page(item.url);
          const { fetch: _f, ...rest } = data;
          data = { ...rest, live: true, tw: w, ar: h / w };
        }
      }
      node = {
        id: newId("media", out),
        type: "media",
        position: { x: c.x - data.tw / 2, y: c.y - (data.tw * data.ar) / 2 },
        selected: true,
        data,
      };
    }
    const joined = opts.free === "nudge" ? reparent([...out, node], node.id) : null;
    if (joined && joined.find((n) => n.id === node.id)?.parentId) {
      // Dropped on a frame: it joins the frame where it was let go.
      out = joined;
    } else if (opts.free) {
      // Placed by click/key, or dropped on open canvas: the nearest open spot, so it never lands on another card.
      // The card takes its file's aspect once loaded, so it reserves a square of its long side around its centre.
      const r = nodeRect([...out, node], node.id);
      const side = Math.max(r.w, r.h, LONG_SIDE);
      // Plus room above for its selection bar, so the bar does not land on a neighbour.
      const BAR = 56;
      const box = { x: r.x + r.w / 2 - side / 2, y: r.y + r.h / 2 - side / 2 - BAR, w: side, h: side + BAR };
      // A drop stays close to where it was let go (at most ~120px away); a click may look further.
      const spot = freeSpot(out, box, opts.free === "nudge" ? 3 : 60);
      out = [...out, { ...node, position: { x: node.position.x + spot.x - box.x, y: node.position.y + spot.y - box.y } }];
    } else {
      out = reparent([...out, node], node.id);
    }
  });
  return out;
}

const GAP = 24;
/** A page card's title and site, under its picture. */
const CAPTION = 76;

/**
 * `fitted`: the page card `was` after it took its picture's shape. It steps aside when it would now
 * cover a card it did not touch before; one put on top of another by hand stays where it is.
 */
export function stepAside(nodes: BoardNode[], was: BoardNode, fitted: BoardNode): BoardNode {
  if (fitted.type !== "media" || fitted.data.kind !== "Link" || fitted === was || fitted.parentId) return fitted;
  const others = nodes.filter((n) => n.id !== was.id && !n.parentId && !n.hidden && n.type !== "frame").map((n) => ({ n, r: nodeRect(nodes, n.id) }));
  const hits = (a: { x: number; y: number; w: number; h: number }) => new Set(others.filter(({ r }) => a.x < r.x + r.w && r.x < a.x + a.w && a.y < r.y + r.h && r.y < a.y + a.h).map(({ n }) => n.id));
  const size = { w: fitted.data.tw, h: Math.round(fitted.data.tw * fitted.data.ar) + CAPTION };
  // Until its picture came it was only a title and a site high.
  const before = hits({ ...was.position, w: was.type === "media" ? was.data.tw : 0, h: CAPTION });
  if ([...hits({ ...fitted.position, ...size })].every((id) => before.has(id))) return fitted;
  return { ...fitted, position: freeSpot(others.map(({ n }) => n), { ...fitted.position, ...size }) };
}

/** `r` moved by the smallest step on a ring around it so it overlaps no top-level node (with a 24px gap). */
export function freeSpot(nodes: BoardNode[], r: { x: number; y: number; w: number; h: number }, rings = 60): { x: number; y: number } {
  const others = nodes.filter((n) => !n.parentId && !n.hidden).map((n) => nodeRect(nodes, n.id));
  const clear = (x: number, y: number) =>
    others.every((o) => x + r.w + GAP <= o.x || o.x + o.w + GAP <= x || y + r.h + GAP <= o.y || o.y + o.h + GAP <= y);
  if (clear(r.x, r.y)) return { x: r.x, y: r.y };
  const step = 40;
  for (let ring = 1; ring <= rings; ring++) {
    const d = ring * step;
    const tries: [number, number][] = [];
    for (let k = -ring; k <= ring; k++) {
      tries.push([k * step, -d], [k * step, d], [-d, k * step], [d, k * step]);
    }
    tries.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    for (const [dx, dy] of tries) if (clear(r.x + dx, r.y + dy)) return { x: r.x + dx, y: r.y + dy };
  }
  return { x: r.x, y: r.y };
}

/**
 * Cards for files that are still being copied: the same place, spacing and selection as
 * `placeIncoming`, grey and without a file (`copying`). `fillCopied` or `dropCopying` ends each.
 */
export function placeCopying(
  nodes: BoardNode[],
  list: { name: string; kind: MediaData["kind"]; token: string }[],
  at: XYPosition,
): BoardNode[] {
  let out: BoardNode[] = deselect(nodes);
  list.forEach((item, i) => {
    const c = { x: at.x + i * STEP, y: at.y + i * STEP };
    const node: BoardNode = {
      id: newId("media", out),
      type: "media",
      position: { x: c.x - TW / 2, y: c.y - (TW * AR) / 2 },
      selected: true,
      data: { kind: item.kind, name: item.name, file: "", src: "", ...(item.kind === "Audio" ? { tw: AUDIO_TW, ar: AUDIO_AR } : { tw: TW, ar: AR, fit: true as const }), verdict: null, copying: item.token },
    };
    out = reparent([...out, node], node.id);
  });
  return out;
}

/** The copy finished: the card gets its file (the name may differ from the dropped one) and is a normal card. */
export function fillCopied(nodes: BoardNode[], token: string, imported: Imported, fileUrl: (f: string) => string, now?: Date): BoardNode[] {
  const has = (n: BoardNode) => n.type === "media" && n.data.copying === token;
  if (!nodes.some(has)) return nodes;
  return nodes.map((n) => {
    if (!has(n) || n.type !== "media") return n;
    const { copying: _c, ...rest } = n.data;
    const { file, size } = imported;
    return {
      ...n,
      data: {
        ...rest,
        file,
        name: file,
        bytes: size,
        added: today(now),
        src: rest.kind === "Image" ? fileUrl(file) : "",
        ...playable(rest.kind, file, fileUrl),
      },
    } as BoardNode;
  });
}

/** Ids of the placeholder card(s) of `token`. */
export function copyingIds(nodes: BoardNode[], token: string): Set<string> {
  return new Set(nodes.filter((n) => n.type === "media" && n.data.copying === token).map((n) => n.id));
}

/** The edges that touch none of `ids`; the same array when none did (ids get reused, so a stale edge must not stay). */
export function dropEdgesOf<E extends { source: string; target: string }>(edges: E[], ids: Set<string>): E[] {
  if (ids.size === 0) return edges;
  const left = edges.filter((e) => !ids.has(e.source) && !ids.has(e.target));
  return left.length === edges.length ? edges : left;
}

/** The copy failed: the placeholder goes (the edges on it go with `dropEdgesOf`). */
export function dropCopying(nodes: BoardNode[], token: string): BoardNode[] {
  const has = (n: BoardNode) => n.type === "media" && n.data.copying === token;
  return nodes.some(has) ? nodes.filter((n) => !has(n)) : nodes;
}

/** A web page's card is read, not only looked at: one width, as tall as its picture. */
export const PAGE_W = 320;

/**
 * A newly placed card (`fit`) takes the aspect of its loaded picture (`w`×`h`): long side 280, same
 * centre. Once only; a card without the flag (loaded, demo, resized by hand) is returned as it is.
 */
export function fitAspect(node: BoardNode, w: number, h: number): BoardNode {
  if (node.type !== "media" || !node.data.fit) return node;
  const { fit: _f, ...data } = node.data;
  if (!(w > 0 && h > 0)) return { ...node, data };
  const ar = h / w;
  // Its top stays: a page grows down, away from the card its arrow comes from.
  if (data.kind === "Link") return { ...node, position: { x: node.position.x + (data.tw - PAGE_W) / 2, y: node.position.y }, data: { ...data, tw: PAGE_W, ar } };
  const tw = ar > 1 ? Math.round(LONG_SIDE / ar) : LONG_SIDE;
  const dx = (data.tw - tw) / 2;
  const dy = (Math.round(data.tw * data.ar) - Math.round(tw * ar)) / 2;
  return { ...node, position: { x: node.position.x + dx, y: node.position.y + dy }, data: { ...data, tw, ar } };
}

/** Sets `data.src` on the media card(s) of `file`; the same array when none matched. */
export function withPreview(nodes: BoardNode[], file: string, src: string): BoardNode[] {
  let hit = false;
  const out = nodes.map((n) => {
    if (n.type !== "media" || n.data.file !== file) return n;
    hit = true;
    return { ...n, data: { ...n.data, src } } as BoardNode;
  });
  return hit ? out : nodes;
}
