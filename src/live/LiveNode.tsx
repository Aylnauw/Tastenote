import { createContext, useContext } from "react";
import { type Node, type NodeProps, useReactFlow, useViewportStore } from "@xyflow/react";
import { Handles, useShowHandles } from "../board/nodes/Handles";
import { Icon, type IconName } from "../board/icons";
import type { BoardNode, MediaData } from "../board/types";
import { siteOf } from "../web/address";
import { titleOf } from "../web/pageCard";
import { liveHost, keyOf, MIN_H, MIN_W, shownOf } from "./live";
import { useLive } from "./store";

/** What a page's card asks of the board. */
export type LiveActions = { board: string; menu(id: string, at: DOMRect): void; full(id: string | null): void; /** Opens the page the card shows in the side panel. */ panel(id: string): void };
export const LiveContext = createContext<LiveActions | null>(null);

/** On screen narrower than this, a card has only its menu. */
const ROOM = 300;

export const LiveButton = ({ icon, label, off, onClick }: { icon: IconName; label: string; off?: boolean; onClick(e: React.MouseEvent<HTMLButtonElement>): void }) => (
  <button type="button" className={icon === "more" ? "live-b live-more nodrag nopan" : "live-b nodrag nopan"} aria-label={label} title={label} disabled={off} onClick={(e) => { e.stopPropagation(); onClick(e); }}>
    <Icon name={icon} />
  </button>
);

/** A page on the board: a see-through box over the live page behind it, with its title and buttons above. */
export function LiveNode({ id, data, selected }: NodeProps<Node<MediaData, "media">>) {
  const { setNodes, getNode } = useReactFlow<BoardNode>();
  const act = useContext(LiveContext);
  const key = keyOf(act?.board ?? "", id, data);
  const page = useLive((s) => s.pages[key]);
  const awake = useLive((s) => s.awake.has(key));
  const [w, h] = [data.tw, Math.round(data.tw * data.ar)];
  const zoom = useViewportStore((s) => s.transform[2]);
  const roomy = w * zoom >= ROOM;
  const shown = shownOf(data);
  const site = siteOf((!shown.video && page?.url) || data.source || "");
  const go = (action: string) => liveHost()?.tell({ t: "go", id: key, action });
  const resize = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (!getNode(id) || e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const [x0, y0] = [e.clientX, e.clientY];
    const to = (ev: PointerEvent, resizing: boolean) => {
      let tw = Math.max(MIN_W, Math.round(w + (ev.clientX - x0) / zoom));
      let th = Math.max(MIN_H, Math.round(h + (ev.clientY - y0) / zoom));
      // A video keeps its shape, or it would lie between black bars.
      if (shown.video) {
        const [dx, dy] = [(ev.clientX - x0) / zoom, (ev.clientY - y0) / zoom / data.ar];
        tw = Math.max(MIN_W, Math.round(w + (Math.abs(dx) > Math.abs(dy) ? dx : dy)));
        th = tw * data.ar;
      }
      // `resizing` makes the whole drag one step of ⌘Z.
      setNodes((ns) => ns.map((n) => (n.id === id && n.type === "media" ? { ...n, resizing, data: { ...n.data, tw, ar: th / tw } } : n)));
    };
    const move = (ev: PointerEvent) => to(ev, true);
    const up = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      to(ev, false);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const failed = page?.failed && !page.loading ? page.failed : null;
  return (
    <div className={selected ? "live is-selected" : "live"} style={{ width: w, height: h, "--live-z": zoom } as React.CSSProperties} data-live={id} data-awake={awake && !failed ? "" : undefined}>
      <div className="live-bar" style={{ width: `calc(${w}px * var(--live-z, 1))` }}>
        <span className="live-name" title="Double-click to open in the side panel" onDoubleClick={(e) => { e.stopPropagation(); act?.panel(id); }} data-loading={page?.loading ? "" : undefined}>
          <b>{page?.title || titleOf(data.mdText) || site}</b>
          {selected && roomy && <span>/ {site}</span>}
        </span>
        {selected && (
          <span className="live-bs">
            {roomy && <LiveButton icon="back" label="Back" off={!page?.canBack} onClick={() => go("back")} />}
            {roomy && <LiveButton icon="fwd" label="Forward" off={!page?.canForward} onClick={() => go("forward")} />}
            {roomy && <LiveButton icon="full" label="Fill the window" onClick={() => act?.full(id)} />}
            {roomy && <LiveButton icon="reload" label="Reload" onClick={() => go("reload")} />}
            <LiveButton icon="more" label="Page menu" onClick={(e) => act?.menu(id, e.currentTarget.getBoundingClientRect())} />
          </span>
        )}
      </div>
      {failed ? (
        <div className="live-none" role="status">
          <b>Couldn't load this page</b>
          <p>{failed}</p>
          <button type="button" className="nodrag nopan" onClick={() => go(page?.url || shown.url)}>Try again</button>
        </div>
      ) : !awake && (data.src ? <img className="live-still" src={data.src} alt="" draggable={false} /> : <div className="live-none"><p>{site}</p></div>)}
      {selected && <span className="live-grip nodrag nopan" onPointerDown={resize} />}
      <Handles show={useShowHandles(selected)} />
    </div>
  );
}
