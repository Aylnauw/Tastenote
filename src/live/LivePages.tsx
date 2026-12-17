import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getBezierPath, Position, useReactFlow, useViewport } from "@xyflow/react";
import { sideToward } from "../board/geometry";
import type { BoardNode } from "../board/types";
import { siteOf } from "../web/address";
import type { Rect } from "../web/host";
import { videoOf } from "../web/sites";
import { awakeOf, holes, type LinkDrag, liveHost, MIN_W, onScreen, pageSize, type Spot, spotsOf } from "./live";
import { LiveButton } from "./LiveNode";
import { liveStore, useLive } from "./store";
import "./live.css";

/** What of the app's can lie over a page and takes the pointer there. */
const OVER = [
  ".titlebar", ".toolbar", ".zoom", ".ctx", ".side:not(.is-closed)", ".inbox", ".wp", ".pvd", ".live-full", ".live-grip", ".live .hdl-on", ".search-scrim", ".dialog-scrim", ".emoji-pick",
  "[role=menu]", "[role=dialog]", "[role=alertdialog]", "[role=status]:not(.live-none)",
  ".react-flow__node-memo", ".react-flow__node-comment", ".react-flow__node-page", ".react-flow__resize-control",
].join(", ");
/** The bar over a page that fills the window. */
const BAR = 40;
const TITLEBAR = 46;

const boxOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
};
const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

type Props = {
  board: string;
  nodes: BoardNode[];
  /** The select tool is in hand: the selected page takes the pointer. */
  using: boolean;
  /** Something else stands in the board's place. */
  off: boolean;
  color: string;
  full: string | null;
  onFull(id: string | null): void;
  /** A page has loaded: its card may want its title and its picture. */
  onLoaded(id: string, title: string): void;
  /** A link let go on the board: the card it came from, and the middle of the new page. */
  onLink(from: string, url: string, at: { x: number; y: number }, size: { w: number; h: number }): void;
};

/** Keeps the live pages behind the board where their cards are. */
export function LivePages({ board, nodes, using, off, color, full, onFull, onLoaded, onLink }: Props) {
  const host = liveHost()!;
  const { x, y, zoom: z } = useViewport();
  const [dom, setDom] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setDom(document.querySelector<HTMLElement>("main.canvas > .react-flow")), []);
  const [ready, setReady] = useState(false);
  const was = useRef<Spot[]>([]);
  // The same array while no page moved, so a card dragged elsewhere costs nothing here.
  const spots = useMemo(() => {
    const next = spotsOf(board, nodes);
    return JSON.stringify(next) === JSON.stringify(was.current) ? was.current : (was.current = next);
  }, [board, nodes]);
  const any = spots.length > 0;
  const mineFull = full && !off ? spots.find((s) => s.node === full) : undefined;
  const picked = nodes.filter((n) => n.selected);
  const inUse = mineFull ?? (using && !off && picked.length === 1 ? spots.find((s) => s.node === picked[0].id) : undefined);

  useEffect(() => {
    if (!any) return;
    let live = true;
    host.start().then(() => live && setReady(true), (e: unknown) => console.error("live pages did not start", e));
    return () => {
      live = false;
      setReady(false);
      host.tell({ t: "hit", on: [], over: [] });
      host.tell({ t: "pages", list: [] });
      liveStore.set({ pages: {}, awake: new Set(), link: null });
    };
  }, [host, any]);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("has-live", ready && !off);
    return () => document.documentElement.classList.remove("has-live");
  }, [ready, off]);
  useEffect(() => {
    const n = parseInt(color.slice(1), 16);
    if (ready) host.tell({ t: "color", r: (n >> 16) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 });
  }, [host, ready, color]);

  // ---- which pages are awake ----

  const seen = useRef(new Map<string, number>());
  const awake = useLive((s) => s.awake);
  const view = useRef({ x, y, z });
  view.current = { x, y, z };
  useEffect(() => {
    if (!ready || !dom) return;
    const look = () => {
      const { x, y, z } = view.current;
      const r = boxOf(dom);
      const next = awakeOf(spots, { x: -x / z, y: -y / z, w: r.w / z, h: r.h / z }, seen.current, Date.now(), spots.find((s) => s.node === full)?.id);
      const now = liveStore.get().awake;
      if (next.size !== now.size || [...next].some((id) => !now.has(id))) liveStore.set({ awake: next });
    };
    look();
    const t = setInterval(look, 400);
    return () => clearInterval(t);
  }, [ready, dom, spots, board, full]);

  // ---- where they are ----

  const [win, setWin] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setWin({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const fullId = mineFull?.id;
  useLayoutEffect(() => {
    if (!ready) return;
    const list = spots.filter((s) => awake.has(s.id)).map((s): Spot =>
      fullId === undefined ? { ...s, hidden: off } : s.id === fullId ? { ...s, at: { x: 0, y: 0, w: win.w, h: win.h - TITLEBAR - BAR }, full: true } : { ...s, hidden: true });
    host.tell({ t: "pages", list });
  }, [host, ready, spots, awake, off, fullId, win]);

  // In the same commit as the board's own move, so both reach the screen together.
  useLayoutEffect(() => {
    if (!ready || !dom) return;
    document.documentElement.style.setProperty("--live-z", String(z));
    if (fullId !== undefined) return host.tell({ t: "view", at: { x: 0, y: TITLEBAR + BAR, w: win.w, h: win.h - TITLEBAR - BAR }, x: 0, y: 0, z: 1 });
    const at = boxOf(dom);
    host.tell({ t: "view", at, x, y, z });
    const dots = dom.querySelector<SVGElement>(".react-flow__background");
    if (dots) dots.style.clipPath = `path(evenodd, "${holes(at.w, at.h, spots.filter((s) => awake.has(s.id)).map((s) => onScreen(s.at, x, y, z)))}")`;
    return undefined;
  }, [host, ready, dom, x, y, z, spots, awake, fullId, win]);

  // The page in use takes the pointer; menus and bars over it keep theirs.
  useEffect(() => {
    if (!ready || !dom) return;
    if (!inUse) {
      host.tell({ t: "hit", on: [], over: [] });
      return;
    }
    const say = () => {
      const c = boxOf(dom);
      const r = onScreen(inUse.at, x, y, z);
      const on = inUse.id === fullId ? { x: 0, y: TITLEBAR + BAR, w: win.w, h: win.h - TITLEBAR - BAR } : { ...r, x: r.x + c.x, y: r.y + c.y };
      const over = [...document.querySelectorAll(OVER)].filter((el) => fullId === undefined || !el.closest(".side, .toolbar, .zoom, .react-flow, .inbox")).map(boxOf).filter((b) => b.w && b.h);
      host.tell({ t: "hit", on: [on], over });
    };
    say();
    // A menu that opens over the page is known at once; one that only slides, a moment later.
    const opened = new MutationObserver(say);
    opened.observe(document.body, { childList: true });
    const again = setInterval(say, 250);
    return () => {
      opened.disconnect();
      clearInterval(again);
    };
  }, [host, ready, dom, x, y, z, inUse, fullId, win]);
  // The keys leave the page with the selection.
  const usedId = inUse?.id;
  useEffect(() => {
    if (!ready || usedId === undefined) return;
    return () => host.tell({ t: "keys" });
  }, [host, ready, usedId]);

  // ---- what they say ----

  const told = useRef(new Set<string>());
  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    let last = "";
    const read = async () => {
      const pages = await host.states().catch(() => null);
      if (!live || !pages) return;
      const text = JSON.stringify(pages);
      if (text === last) return;
      last = text;
      liveStore.set({ pages });
      for (const [id, p] of Object.entries(pages)) {
        if (told.current.has(id) || p.loading || p.failed || p.canBack) continue;
        // A player may have no title.
        if (!p.title && !now.current.spots.find((s) => s.id === id)?.video) continue;
        told.current.add(id);
        // Once its first pictures are in.
        setTimeout(() => {
          const card = now.current.spots.find((s) => s.id === id)?.node;
          if (live && card) loaded.current(card, p.title);
        }, 2500);
      }
    };
    const t = setInterval(() => void read(), 400);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [host, ready, board]);

  // ---- links dragged out ----

  const { screenToFlowPosition } = useReactFlow();
  const link = useLive((s) => s.link);
  const now = useRef({ spots, onLink });
  now.current = { spots, onLink };
  /** The page a link would open as, if it were let go there; null over a page it came from or over a panel. */
  const landing = (d: LinkDrag): { from: Rect; to: Rect; size: { w: number; h: number } } | null => {
    const origin = now.current.spots.find((s) => s.id === d.id);
    if (!origin || !dom) return null;
    const c = boxOf(dom);
    const { x, y, z } = view.current;
    const put = (r: Rect): Rect => ({ ...r, x: r.x + c.x, y: r.y + c.y });
    const from = put(onScreen(origin.at, x, y, z));
    const size = !origin.video && !videoOf(d.url) && siteOf(d.url) === siteOf(origin.url) ? { w: Math.max(MIN_W, origin.at.w), h: origin.at.h } : pageSize(d.url);
    const to = { x: d.x - (size.w * z) / 2, y: d.y - 20, w: size.w * z, h: size.h * z };
    if (inside(from, d.x, d.y) || !document.elementFromPoint(d.x, d.y)?.closest("main.canvas")) return null;
    return { from, to, size };
  };
  const landingNow = useRef(landing);
  landingNow.current = landing;
  useEffect(() => {
    if (!ready) return;
    return host.links((d) => {
      liveStore.set({ link: d.phase === "move" ? d : null });
      const there = d.phase === "drop" ? landingNow.current(d) : null;
      if (!there) return;
      const mid = screenToFlowPosition({ x: there.to.x + there.to.w / 2, y: there.to.y + there.to.h / 2 });
      const from = now.current.spots.find((s) => s.id === d.id)?.node;
      if (from) now.current.onLink(from, d.url, mid, there.size);
    });
  }, [host, ready, board, screenToFlowPosition]);

  return (
    <>
      {link && createPortal(<LinkOut link={link} there={landing(link)} />, document.body)}
      {mineFull && createPortal(<FullBar spot={mineFull} onClose={() => onFull(null)} />, document.body)}
    </>
  );
}

const meets = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const onSide = (r: Rect, side: string) => ({
  t: { x: r.x + r.w / 2, y: r.y, side: Position.Top },
  b: { x: r.x + r.w / 2, y: r.y + r.h, side: Position.Bottom },
  l: { x: r.x, y: r.y + r.h / 2, side: Position.Left },
  r: { x: r.x + r.w, y: r.y + r.h / 2, side: Position.Right },
})[side as "t" | "r" | "b" | "l"];

/** A link on its way: what it is, an arrow from its page, and the outline of where the page will be. */
function LinkOut({ link, there }: { link: LinkDrag; there: { from: Rect; to: Rect } | null }) {
  let path = "";
  if (there) {
    const { from } = there;
    // Over its own page there is no side to come in at: the arrow goes to the pointer.
    const to = meets(there.from, there.to) ? { x: link.x, y: link.y, w: 1, h: 1 } : there.to;
    const mid = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    // The sides the arrow will have once the page is there.
    const [a, b] = [sideToward(from, mid(to)), sideToward(to, mid(from))];
    const [s, t] = [onSide(from, a), onSide(to, b)];
    [path] = getBezierPath({ sourceX: s.x, sourceY: s.y, sourcePosition: s.side, targetX: t.x, targetY: t.y, targetPosition: t.side });
  }
  return (
    <div className="live-out" aria-hidden="true">
      {there && (
        <>
          <svg><path d={path} /></svg>
          <div className="live-land" style={{ left: there.to.x, top: there.to.y, width: there.to.w, height: there.to.h }} />
        </>
      )}
      <div className="live-ghost" style={{ left: link.x + 12, top: link.y + 12 }}>
        <b>{link.text || siteOf(link.url)}</b>
        <span>{siteOf(link.url)}</span>
      </div>
    </div>
  );
}

/** The bar over a page that fills the window. Esc, or the button, puts the page back on the board. */
function FullBar({ spot, onClose }: { spot: Spot; onClose(): void }) {
  const page = useLive((s) => s.pages[spot.id]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    document.documentElement.classList.add("live-is-full");
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("[role=dialog], [role=menu]")) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      document.documentElement.classList.remove("live-is-full");
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  const go = (action: string) => liveHost()?.tell({ t: "go", id: spot.id, action });
  const url = page?.url || spot.url;
  return (
    <div className="live-full" style={{ top: TITLEBAR, height: BAR }} role="toolbar" aria-label="Page">
      <LiveButton icon="back" label="Back" off={!page?.canBack} onClick={() => go("back")} />
      <LiveButton icon="fwd" label="Forward" off={!page?.canForward} onClick={() => go("forward")} />
      <LiveButton icon="reload" label="Reload" onClick={() => go("reload")} />
      <span className="live-name" data-loading={page?.loading ? "" : undefined}><b>{page?.title || siteOf(url)}</b><span>/ {siteOf(url)}</span></span>
      <button type="button" className="live-done" onClick={onClose}>Back to board</button>
    </div>
  );
}
