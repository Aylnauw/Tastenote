import { type RefObject, useCallback } from "react";
import { useReactFlow } from "@xyflow/react";
import { blink, motion, nodeElement, onFrames } from "./dom";
import type { Rect } from "./geometry";
import { coveredSides, LEFT_W, READ_W, webPanelWidth } from "./panelSizes";
import { ZOOM_MIN } from "./uiState";

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/** The canvas in window px, and the part of its width that the side panels leave clear. */
function clearArea(canvas: DOMRect, rightPanel = document.querySelector("aside.right")) {
  const left = document.querySelector("aside.left")?.getBoundingClientRect().right ?? canvas.left;
  const right = rightPanel?.getBoundingClientRect().left ?? canvas.right;
  return { left: Math.max(canvas.left, left), right: Math.min(canvas.right, right), top: canvas.top, bottom: canvas.bottom };
}

/** Whether at least 20 px of a box shows in `area`. */
const peeks = (r: { left: number; right: number; top: number; bottom: number }, area: ReturnType<typeof clearArea>) =>
  r.right > area.left + 20 && r.left < area.right - 20 && r.bottom > area.top + 20 && r.top < area.bottom - 20;

/** Every way the app moves the board by itself, so that what matters is not under a panel, the toolbar or off the screen. */
export function useBoardView(canvasEl: RefObject<HTMLElement | null>, leftOpen: boolean) {
  const { setCenter, getZoom, getInternalNode, setViewport, getViewport } = useReactFlow();

  /** Pans to the middle of a node at the zoom of now. */
  const centreOn = useCallback((id: string, duration: number, opts: { zoom?: number; ease?: (t: number) => number } = {}) => {
    const n = getInternalNode(id);
    if (!n) return;
    const { x, y } = n.internals.positionAbsolute;
    void setCenter(x + (n.measured.width ?? 0) / 2, y + (n.measured.height ?? 0) / 2, { zoom: getZoom(), duration: motion(duration), ...opts });
  }, [getInternalNode, setCenter, getZoom]);

  /** A new item placed near the toolbar or a panel is brought into the clear part of the canvas, so you see what you type. */
  const keepNewInView = useCallback(() => {
    onFrames(() => {
      const els = [...document.querySelectorAll<HTMLElement>(".react-flow__node.selected")];
      const canvas = document.querySelector<HTMLElement>(".react-flow");
      if (!canvas || els.length === 0 || els.some((el) => getComputedStyle(el).visibility === "hidden")) return false;
      const c = canvas.getBoundingClientRect();
      const covered = coveredSides(canvas.closest(".canvas") ?? canvas);
      const bar = document.querySelector(".toolbar")?.getBoundingClientRect();
      const head = document.querySelector("header.titlebar")?.getBoundingClientRect();
      // Only what is actually hidden (under a panel, the top bar or the toolbar) moves the board; a small gap is enough,
      // so placing things near an edge does not shift everything under the next click.
      const safe = { l: c.left + covered.left + 8, r: c.right - covered.right - 8, t: Math.max(c.top, head ? head.bottom : 0) + 8, b: (bar ? bar.top : c.bottom) - 8 };
      // A comment's bubble and field hang outside its node box, so they count too.
      const parts = els.flatMap((el) => [el, ...el.querySelectorAll<HTMLElement>("textarea, input, .bubble, .comment-bubble")]).map((el) => el.getBoundingClientRect());
      const box = { l: Math.min(...parts.map((r) => r.left)), r: Math.max(...parts.map((r) => r.right)), t: Math.min(...parts.map((r) => r.top)), b: Math.max(...parts.map((r) => r.bottom)) };
      const dx = box.l < safe.l ? safe.l - box.l : box.r > safe.r ? safe.r - box.r : 0;
      const dy = box.t < safe.t ? safe.t - box.t : box.b > safe.b ? safe.b - box.b : 0;
      if (dx || dy) {
        const v = getViewport();
        void setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom }, { duration: motion(200) });
      }
      return true;
    });
  }, [getViewport, setViewport]);

  /** Pans to a node that is out of sight or under a panel (the page beside the board counts as one). */
  const revealIfHidden = useCallback((id: string) => {
    const el = nodeElement(id);
    const c = canvasEl.current?.getBoundingClientRect();
    if (!el || !c) return;
    const area = clearArea(c, document.querySelector(".pvd") ?? document.querySelector("aside.right"));
    if (!peeks(el.getBoundingClientRect(), area)) centreOn(id, 220);
  }, [canvasEl, centreOn]);

  /** The same for a place on the board, where something was. */
  const revealFlowRect = useCallback((r: Rect) => {
    const c = canvasEl.current?.getBoundingClientRect();
    if (!c) return;
    const v = getViewport();
    const left = r.x * v.zoom + v.x + c.left;
    const top = r.y * v.zoom + v.y + c.top;
    if (peeks({ left, top, right: left + r.w * v.zoom, bottom: top + r.h * v.zoom }, clearArea(c))) return;
    void setCenter(r.x + r.w / 2, r.y + r.h / 2, { zoom: v.zoom, duration: motion(220) });
  }, [canvasEl, getViewport, setCenter]);

  /** Pans a node to the centre (at most 300 ms, decelerating), then makes sure that it got there. */
  const jumpTo = useCallback((id: string) => {
    if (!getInternalNode(id)) return;
    const zoom = getZoom();
    centreOn(id, 260, { zoom, ease: easeOutCubic });
    blink(nodeElement(id));
    // Check where it really landed (a pinned comment's stored position can lag its card) and correct if it is not in view.
    setTimeout(() => {
      const el = nodeElement(id);
      const c = canvasEl.current?.getBoundingClientRect();
      if (!el || !c) return;
      const v = getViewport();
      // A long jump can still be in flight (zoomed out halfway): finish it at the zoom it started from.
      if (Math.abs(v.zoom - zoom) > 0.001) return centreOn(id, 160, { zoom });
      const r = el.getBoundingClientRect();
      const area = clearArea(c);
      if (r.left >= area.left && r.right <= area.right && r.top >= area.top && r.bottom <= area.bottom - 80) return;
      const dx = (area.left + area.right) / 2 - (r.left + r.width / 2);
      const dy = (area.top + area.bottom) / 2 - (r.top + r.height / 2);
      void setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom }, { duration: motion(160) });
    }, motion(260) + 60);
  }, [canvasEl, centreOn, getInternalNode, getZoom, getViewport, setViewport]);

  /** The clear width between the left panel and what stands on the right, in canvas px. */
  const clearWidth = (right: number) => {
    // The Inbox tray hangs at the board's right edge.
    const tray = canvasEl.current?.querySelector<HTMLElement>(".card.is-pending")?.offsetWidth ?? 0;
    return { from: (leftOpen ? LEFT_W : 0) + 24, to: window.innerWidth - right - 24 - (tray ? tray + 24 : 0) };
  };

  /** Moves the board so that `rect` shows between the left panel, the right one (`right` wide: the web panel's width if not given) and the toolbar. */
  const clearOfPanel = (rect: Rect, right = webPanelWidth()) => {
    const v = getViewport();
    const by = (from: number, size: number, min: number, max: number) => {
      const to = from + size;
      return to > max ? Math.max(max - to, min - from) : from < min ? min - from : 0;
    };
    const x = clearWidth(right);
    const dx = by(rect.x * v.zoom + v.x, rect.w * v.zoom, x.from, x.to);
    // The toolbar with its messages is at the bottom.
    const dy = by(rect.y * v.zoom + v.y, rect.h * v.zoom, 24, (canvasEl.current?.clientHeight ?? window.innerHeight) - 140);
    if (dx !== 0 || dy !== 0) void setViewport({ ...v, x: v.x + dx, y: v.y + dy }, { duration: motion(220) });
  };

  /** The same for two rects together; what is too wide to pan into view is zoomed out just enough. */
  const showBoth = (a: Rect, b: Rect, right: number) => {
    const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
    const both = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
    const { from, to } = clearWidth(right);
    const v = getViewport();
    if (both.w * v.zoom <= to - from) return clearOfPanel(both, right);
    const zoom = Math.max(ZOOM_MIN, (to - from) / both.w);
    // Their height on screen stays.
    void setViewport({ zoom, x: from - both.x * zoom, y: v.y + (both.y + both.h / 2) * (v.zoom - zoom) }, { duration: motion(220) });
  };

  /** Makes room for the reading panel, as far as the left panel allows. */
  const clearOfReading = (rect: Rect) => {
    const v = getViewport();
    const over = (rect.x + rect.w) * v.zoom + v.x + 24 - (window.innerWidth - READ_W);
    const room = rect.x * v.zoom + v.x - (leftOpen ? LEFT_W : 0) - 24;
    const dx = Math.min(over, room);
    if (dx > 0) void setViewport({ ...v, x: v.x - dx }, { duration: motion(220) });
  };

  return { centreOn, keepNewInView, revealIfHidden, revealFlowRect, jumpTo, clearOfPanel, clearOfReading, showBoth };
}
