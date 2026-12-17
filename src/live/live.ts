// Live pages on the board (src-tauri/src/live.rs): real web views behind the app's see-through page.
// In a browser there are none; a test stands one in by setting `window.__tastenoteLive`.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isHttpUrl } from "../ingest/rules";
import { ancestorIds } from "../board/model/frames";
import type { BoardNode, MediaData } from "../board/types";
import type { PageState, Rect } from "../web/host";
import { videoOf } from "../web/sites";

/** `id`: the page's key (`keyOf`); `node`: its card; `video`: a video alone, `only` when that takes hiding the rest of its page. */
export type Spot = { id: string; node: string; url: string; at: Rect; video?: true; only?: true; hidden?: boolean; /** It fills the window: no round corners. */ full?: boolean };
export type Message =
  | { t: "view"; at: Rect; x: number; y: number; z: number }
  | { t: "pages"; list: Spot[] }
  | { t: "hit"; on: Rect[]; over: Rect[] }
  /** Back, forward, reload, or an address. */
  | { t: "go"; id: string; action: string }
  | { t: "color"; r: number; g: number; b: number }
  | { t: "keys" };
/** A link on its way out of a page. */
export type LinkDrag = { phase: "move" | "drop" | "cancel"; id: string; url: string; text: string; x: number; y: number };

export interface LiveHost {
  start(): Promise<void>;
  tell(m: Message): void;
  states(): Promise<Record<string, PageState>>;
  /** The page as it shows now, kept as the card's picture. */
  picture(id: string, board: string, file: string): Promise<void>;
  links(f: (d: LinkDrag) => void): () => void;
}

type Channel = { postMessage(body: string): void };
const tauriLive: LiveHost = {
  start: () => invoke("live_start"),
  tell(m) {
    const w = window as { webkit?: { messageHandlers?: { tastenoteLive?: Channel } } };
    w.webkit?.messageHandlers?.tastenoteLive?.postMessage(JSON.stringify(m));
  },
  states: () => invoke("live_states"),
  picture: (id, board, file) => invoke("live_picture", { id, board, file }),
  links(f) {
    const stop = listen<LinkDrag>("live-link", (e) => f(e.payload));
    return () => void stop.then((s) => s());
  },
};

export function liveHost(): LiveHost | null {
  if (typeof window === "undefined") return null;
  if (isTauri()) return tauriLive;
  return (window as { __tastenoteLive?: LiveHost }).__tastenoteLive ?? null;
}

export const canLive = (d: MediaData) => d.kind === "Link" && !d.copying && !!d.source && isHttpUrl(d.source);
export const isLivePage = (d: MediaData) => !!d.live && canLive(d) && liveHost() !== null;

/** The address a living card loads: a video's is its player, unless the card shows the whole page. */
export function shownOf(d: Pick<MediaData, "source" | "whole">): { url: string; video?: true; only?: true } {
  const v = d.source && !d.whole ? videoOf(d.source) : null;
  return v ? { url: v.url, video: true, ...(v.only ? { only: true } : {}) } : { url: d.source ?? "" };
}

/**
 * What a page is kept under: the board, since it keeps its place while another board is open, the card,
 * and the address, since a new card may take the id of one that was deleted.
 */
export const keyOf = (board: string, node: string, d: Pick<MediaData, "source" | "whole">) => `${board}/${node} ${shownOf(d).url}`;

const PAGE = { w: 460, h: 760 };
const WIDE = { w: 900, h: 620 };
/** How big a page opens: narrow, as sites show on a phone; a video site's wide; a video in its own shape, or its `whole` page. */
export function pageSize(url: string, whole = false): { w: number; h: number } {
  const v = whole ? null : videoOf(url);
  if (v) return { w: v.w, h: v.h };
  try {
    const u = new URL(url);
    if (/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|twitch\.tv)$/.test(u.hostname)) return WIDE;
  } catch {
    /* as any page */
  }
  return PAGE;
}
/** The screens a living page can be set to; a site lays itself out for its width. */
export const SCREENS = { Phone: { w: 393, h: 852 }, Pad: { w: 820, h: 1180 }, PC: { w: 1440, h: 900 } } as const;
export type ScreenName = keyof typeof SCREENS;
export const SCREEN_NAMES = Object.keys(SCREENS) as ScreenName[];
/** The screen a page is the size of, if any. */
export const screenOf = (w: number, h: number) => SCREEN_NAMES.find((s) => SCREENS[s].w === w && SCREENS[s].h === h);
export const MIN_W = 260;
export const MIN_H = 200;

/** The live pages of a board, in board coordinates. */
export function spotsOf(board: string, nodes: BoardNode[], live = isLivePage): Spot[] {
  const by = new Map(nodes.map((n) => [n.id, n]));
  return nodes.flatMap((n) => {
    if (n.type !== "media" || n.hidden || !live(n.data)) return [];
    let { x, y } = n.position;
    for (const id of ancestorIds(nodes, n.id)) {
      x += by.get(id)?.position.x ?? 0;
      y += by.get(id)?.position.y ?? 0;
    }
    return [{ id: keyOf(board, n.id, n.data), node: n.id, ...shownOf(n.data), at: { x, y, w: n.data.tw, h: Math.round(n.data.tw * n.data.ar) } }];
  });
}

/** At most this many pages are awake at once; each is a web process of its own. */
export const AWAKE_MAX = 10;
/** A page out of sight stays awake this long. */
const LINGER = 90_000;

/**
 * The pages that are awake: those in sight or close to it, nearest the middle first, then those that
 * were in sight a moment ago. `seen` is when each was last near; it is kept up here.
 */
export function awakeOf(spots: Spot[], view: Rect, seen: Map<string, number>, now: number, must: string | null = null): Set<string> {
  const near = { x: view.x - view.w / 2, y: view.y - view.h / 2, w: view.w * 2, h: view.h * 2 };
  const [cx, cy] = [view.x + view.w / 2, view.y + view.h / 2];
  const far = (s: Spot) => Math.hypot(s.at.x + s.at.w / 2 - cx, s.at.y + s.at.h / 2 - cy);
  const meets = (s: Spot) => s.at.x < near.x + near.w && s.at.x + s.at.w > near.x && s.at.y < near.y + near.h && s.at.y + s.at.h > near.y;
  const close = spots.filter((s) => s.id === must || meets(s)).sort((a, b) => Number(b.id === must) - Number(a.id === must) || far(a) - far(b));
  const first = close.slice(0, AWAKE_MAX);
  for (const s of first) seen.set(s.id, now);
  const on = new Set(first.map((s) => s.id));
  const lately = spots.filter((s) => !on.has(s.id) && now - (seen.get(s.id) ?? -Infinity) < LINGER).sort((a, b) => seen.get(b.id)! - seen.get(a.id)!);
  for (const s of lately.slice(0, AWAKE_MAX - on.size)) on.add(s.id);
  return on;
}

/** Where a spot is in the canvas with the board at `x`, `y`, `z`. */
export const onScreen = (r: Rect, x: number, y: number, z: number): Rect => ({ x: r.x * z + x, y: r.y * z + y, w: r.w * z, h: r.h * z });

/** A path over a `w` by `h` box with a hole for every rect (even-odd). */
export function holes(w: number, h: number, rects: Rect[]): string {
  const box = (r: Rect) => `M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}z`;
  return [box({ x: 0, y: 0, w, h }), ...rects.map(box)].join("");
}
