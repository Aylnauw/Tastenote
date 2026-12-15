import { useCallback, useEffect, useRef, useState } from "react";
import { useReactFlow, useViewport } from "@xyflow/react";
import { chromePadding } from "./chromePadding";
import { motion } from "./dom";
import { Icon } from "./icons";
import { PopMenu } from "./PopMenu";
import { formatZoom, isTypingTarget, ZOOM_MAX, ZOOM_MIN } from "./uiState";

/** `off`: something covers the board (the graph), so its zoom keys are not the board's to take. */
export function ZoomChip({ off = false }: { off?: boolean }) {
  const { zoom } = useViewport();
  const { zoomTo, fitView, getNodes, getNodesBounds, getViewport, setViewport } = useReactFlow();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  // No zoom animation under reduced motion.
  const d = { duration: motion(220) };
  // Presses during the zoom animation build on where the last press was going, so fast presses all count.
  const aim = useRef({ zoom: 1, at: 0 });
  const step = (factor: number) => {
    const now = performance.now();
    const base = now - aim.current.at < 400 ? aim.current.zoom : zoom;
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, base * factor));
    aim.current = { zoom: next, at: now };
    zoomAbout(next);
  };
  const zoomAbout = (next: number) => {
    // With a selection, zoom about its centre so it stays where it is on screen (not pushed under a panel).
    const sel = getNodes().filter((n) => n.selected);
    if (sel.length === 0) {
      void zoomTo(next, d);
      return;
    }
    const b = getNodesBounds(sel);
    const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const v = getViewport();
    const sx = p.x * v.zoom + v.x;
    const sy = p.y * v.zoom + v.y;
    void setViewport({ x: sx - p.x * next, y: sy - p.y * next, zoom: next }, d);
  };
  const act = {
    in: () => step(1.2),
    out: () => step(1 / 1.2),
    actual: () => zoomAbout(1),
    fit: () => void fitView({ ...d, padding: chromePadding(), maxZoom: 1 }),
    selection: () => {
      const ids = getNodes().filter((n) => n.selected).map((n) => ({ id: n.id }));
      if (ids.length) void fitView({ ...d, nodes: ids, padding: chromePadding(48), maxZoom: 2 });
    },
  };
  const actRef = useRef(act);
  actRef.current = act;
  const offRef = useRef(off);
  offRef.current = off;
  // The same keys as Figma and FigJam: ⌘= / ⌘− / ⌘0, ⇧1 to fit.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || offRef.current || isTypingTarget(e.target)) return;
      const cmd = e.metaKey || e.ctrlKey;
      const a = actRef.current;
      let run: (() => void) | null = null;
      if (cmd && !e.altKey && (e.code === "Equal" || e.key === "=" || e.key === "+")) run = a.in;
      else if (cmd && !e.altKey && !e.shiftKey && (e.code === "Minus" || e.key === "-")) run = a.out;
      else if (cmd && !e.altKey && !e.shiftKey && (e.code === "Digit0" || e.key === "0")) run = a.actual;
      else if (!cmd && !e.altKey && e.shiftKey && (e.code === "Digit1" || e.key === "!")) run = a.fit;
      else if (!cmd && !e.altKey && e.shiftKey && (e.code === "Digit2" || e.key === "@")) run = a.selection;
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <button
        type="button"
        className="zoom"
        title="Zoom"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}
      >
        <span>{formatZoom(zoom)}</span>
        <Icon name="chev" />
      </button>
      {anchor && (
        <PopMenu
          anchor={anchor}
          align="right"
          above
          label="Zoom"
          onClose={close}
          items={[
            { label: "Zoom in", hint: "⌘=", onSelect: act.in },
            { label: "Zoom out", hint: "⌘−", onSelect: act.out },
            "sep",
            { label: "Zoom to 100%", hint: "⌘0", onSelect: act.actual },
            { label: "Zoom to fit", hint: "⇧1", onSelect: act.fit },
            { label: "Zoom to selection", hint: "⇧2", onSelect: act.selection, disabled: !getNodes().some((n) => n.selected) },
          ]}
        />
      )}
    </>
  );
}
