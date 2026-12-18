import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReactFlow, useViewportStore, type XYPosition } from "@xyflow/react";
import { Icon } from "./icons";
import { MEDIA_ICON } from "./layers";
import { coveredSides } from "./panelSizes";
import { inboxDrag } from "./inboxDrag";
import { thumbSize } from "./geometry";
import type { InboxItem } from "./types";
import type { Rect } from "./model/rects";
import { selectionHitsWidget, toScreen } from "./model/overlay";
import { useSelectionFlowRect } from "./overlayStore";

type Props = {
  /** Seen but out of reach: an older version is on the canvas. */
  inert?: boolean;
  items: InboxItem[];
  /** Puts the item on the canvas at `at` (flow coordinates). `free`: placed by click or key, so it goes to open space and joins no frame. */
  onTake(item: InboxItem, at: XYPosition, free?: boolean | "nudge"): Promise<void> | void;
};

/** Floating inbox widget for items waiting to go on the board; hidden when there are none. */
export function InboxCard({ items, onTake, inert }: Props) {
  if (items.length === 0) return null;
  return <div inert={inert} style={{ display: "contents" }}><Widget item={items[0]} count={items.length} onTake={onTake} /></div>;
}

const inside = (r: DOMRect, p: XYPosition) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;

/** The picture, or (no picture, or it failed) the kind icon over one line of the name. */
function Thumb({ item, failed, onFail }: { item: InboxItem; failed: boolean; onFail?: () => void }) {
  const { w, h } = thumbSize(item);
  if (item.src && !failed) {
    return (
      <div className="thumb" style={{ width: w, height: h }}>
        <img src={item.src} alt="" draggable={false} onError={onFail} />
      </div>
    );
  }
  return (
    <div className="thumb is-icon" style={{ width: w, height: h }}>
      <Icon name={MEDIA_ICON[item.kind]} />
      <span className="thumb-name">{item.name}</span>
    </div>
  );
}

/**
 * It steps aside while the selection or its bar sits under it. Dragging the thumbnail out and
 * letting go over the canvas takes the item there; over the widget or off the canvas, nothing happens.
 */
function Widget({ item, count, onTake }: { item: InboxItem; count: number; onTake: Props["onTake"] }) {
  // The src that failed to load; a new src (a preview made later) gets its own try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc === item.src;
  // The grabbed item rides in the drag, so a poll that changes items[0] mid-drag cannot swap it.
  const [drag, send] = useReducer(inboxDrag, null);
  const dragging = drag !== null;
  // Escape cancels a drag.
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") send({ type: "cancel" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragging]);
  const { screenToFlowPosition } = useReactFlow();
  // Own box in canvas px; the canvas is this card's offset parent and React Flow fills it.
  const el = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Rect | null>(null);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const measure = () => setBox({ x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    if (node.offsetParent) ro.observe(node.offsetParent);
    return () => ro.disconnect();
  }, []);
  const sel = useSelectionFlowRect();
  const aside = useViewportStore((s) => selectionHitsWidget(sel && toScreen(sel, s.transform), box, s.width));

  // A press that does not move (or Enter / Space) places the item in the middle of the visible canvas.
  const downAt = useRef<XYPosition | null>(null);
  const viewMiddle = (): XYPosition | null => {
    const canvas = el.current?.offsetParent;
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    const { left: pl, right: pr } = coveredSides(canvas.parentElement ?? canvas);
    return screenToFlowPosition({ x: r.left + pl + (r.width - pl - pr) / 2, y: r.top + r.height / 2 });
  };
  const placeInView = (which: InboxItem = item) => {
    const at = viewMiddle();
    if (at) return onTake(which, at, true);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    downAt.current = { x: e.clientX, y: e.clientY };
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    send({ type: "down", item, x: e.clientX, y: e.clientY });
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag) send({ type: "move", x: e.clientX, y: e.clientY });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const grabbed = drag.item;
    send({ type: "cancel" });
    const p = { x: e.clientX, y: e.clientY };
    const d = downAt.current;
    downAt.current = null;
    if (d && Math.hypot(p.x - d.x, p.y - d.y) < 4) {
      void placeInView();
      return;
    }
    const card = el.current;
    const canvas = card?.offsetParent;
    if (!card || !canvas || inside(card.getBoundingClientRect(), p) || !inside(canvas.getBoundingClientRect(), p)) return;
    onTake(grabbed, screenToFlowPosition(p), "nudge");
  };

  const ghost = drag && thumbSize(drag.item);
  return (
    <div
      ref={el}
      className={aside ? "card is-pending is-aside" : "card is-pending"}
      aria-hidden={aside || undefined}
      style={{ position: "absolute", right: "calc(24px + var(--pr, 0px))", top: 64 }}
    >
      <div className="pending">
        <Icon name="inbox" />
        <span>Inbox · {count}</span>
      </div>
      <div
        className="card-body inbox-grab"
        role="button"
        tabIndex={aside ? -1 : 0}
        aria-label={`Add ${item.name} to the board`}
        title="Drag onto the board, or click to place it"
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          void placeInView();
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => send({ type: "cancel" })}
        onLostPointerCapture={() => send({ type: "cancel" })}
      >
        <Thumb item={item} failed={failed} onFail={() => setFailedSrc(item.src)} />
      </div>
      {drag &&
        ghost &&
        createPortal(
          <div className="inbox-ghost" style={{ left: drag.x - ghost.w / 2, top: drag.y - ghost.h / 2 }}>
            <Thumb item={drag.item} failed={failedSrc === drag.item.src} />
          </div>,
          document.body,
        )}
    </div>
  );
}
