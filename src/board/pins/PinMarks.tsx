import { useContext, useRef, useState } from "react";
import { useReactFlow, useViewportStore } from "@xyflow/react";
import type { Pin, PinKind } from "../../store/pins";
import { Icon } from "../icons";
import { selectOnly } from "../model/selection";
import type { BoardNode, MediaData } from "../types";
import { spread, wholeX } from "./place";
import { PinContext } from "./usePins";

/** The kind's sign, so Steal and Skip are never told apart by colour alone. */
export function PinSign({ kind }: { kind: PinKind }) {
  return (
    <Icon name={kind === "steal" ? "plus" : "minus"} />
  );
}

export const kindName = (k: PinKind) => (k === "steal" ? "Steal" : "Skip");
/** The step an arrow key moves a pin: 1% of the picture, 10% with Shift. Null for other keys. */
export function arrowStep(e: { key: string; shiftKey: boolean }): [number, number] | null {
  const s = e.shiftKey ? 0.1 : 0.01;
  return e.key === "ArrowLeft" ? [-s, 0] : e.key === "ArrowRight" ? [s, 0] : e.key === "ArrowUp" ? [0, -s] : e.key === "ArrowDown" ? [0, s] : null;
}

const label = (p: Pick<Pin, "kind" | "text">) => `${kindName(p.kind)} pin${p.text ? `: ${p.text}` : ""}`;

type Props = { id: string; data: MediaData; w: number; h: number; rect: { x: number; y: number; w: number; h: number }; selected: boolean; /** Which pins sit on the picture now (a video: the frame on screen). */ onPicture: (p: Pick<Pin, "t">) => boolean };

/** The pins over a card's picture: round markers that keep their size on screen, whole-card ones above the card. */
export function PinMarks({ id, data, w, h, rect, selected, onPicture }: Props) {
  const ui = useContext(PinContext);
  const { setNodes, setEdges, getInternalNode } = useReactFlow<BoardNode>();
  // Marks that nobody sees keep the size they had: a zoom draws only the ones in sight, and they catch up as they come in.
  const drawn = useRef(1);
  const zoom = useViewportStore(({ transform: [x, y, z], width, height }) => {
    const at = getInternalNode(id)?.internals.positionAbsolute;
    const away = at && ((at.x + w) * z + x < -40 || at.x * z + x > width + 40 || (at.y + h) * z + y < -40 || at.y * z + y > height + 40);
    return away ? drawn.current : (drawn.current = z);
  });
  const [drag, setDrag] = useState<{ pin: string; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const pins: (Pin | (Omit<Pin, "id"> & { id: null }))[] = data.pins ?? [];
  const draft = ui.open?.node === id && ui.open.pin === null ? [{ ...ui.open, id: null }] : [];
  const all = [...pins, ...draft];
  if (all.length === 0) return null;
  const spots = all.filter((p) => p.x !== undefined && onPicture(p));
  const whole = all.filter((p) => p.x === undefined);

  const open = (pin: string | null) => {
    setNodes((ns) => selectOnly(ns, id));
    setEdges((es) => selectOnly(es, null));
    if (pin !== null) ui.show(id, pin);
  };
  const style = (x: number, y: number) => ({ left: `${x}px`, top: `${y}px`, transform: `translate(-50%, -50%) scale(${1 / zoom})` });

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>, p: Pin) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const [x0, y0] = [e.clientX, e.clientY];
    dragged.current = false;
    let at = { x: p.x!, y: p.y! };
    const move = (ev: PointerEvent) => {
      if (!dragged.current && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      dragged.current = true;
      const inside = (v: number) => Math.min(1, Math.max(0, v));
      at = { x: inside(p.x! + (ev.clientX - x0) / zoom / rect.w), y: inside(p.y! + (ev.clientY - y0) / zoom / rect.h) };
      setDrag({ pin: p.id, ...at });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      if (dragged.current) ui.move(id, p.id, at.x, at.y);
      setDrag(null);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const onKeyDown = (e: React.KeyboardEvent, p: Pin) => {
    const by = arrowStep(e);
    if (by && p.x !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      ui.move(id, p.id, p.x + by[0], p.y! + by[1]);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      // The pin goes, never the card under it.
      e.preventDefault();
      e.stopPropagation();
      ui.remove(id, p.id);
    } else if (e.key === "Enter" || e.key === " ") e.stopPropagation();
  };

  const mark = (p: (typeof all)[number], className: string, at: React.CSSProperties) => {
    const on = ui.open !== null && ui.open.node === id && ui.open.pin === p.id;
    const kind = on ? ui.open!.kind : p.kind;
    return (
      <button
        key={p.id ?? "new"}
        type="button"
        data-pin={p.id ?? "new"}
        // Tab moves from card to card; only the selected card's marks are stops on the way.
        tabIndex={selected ? 0 : -1}
        className={`pin-mark ${className} ${kind}${on ? " on" : ""} nodrag nopan`}
        style={at}
        aria-label={label(p)}
        onPointerDown={p.id !== null && p.x !== undefined ? (e) => onPointerDown(e, p as Pin) : (e) => e.stopPropagation()}
        onKeyDown={p.id !== null ? (e) => onKeyDown(e, p as Pin) : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (dragged.current) { dragged.current = false; return; }
          open(p.id);
        }}
      >
        <PinSign kind={kind} />
      </button>
    );
  };

  return (
    <div className="pin-layer" style={{ width: w, height: h }}>
      {/* Markers keep their size on screen: close ones are drawn apart, the stored spot unchanged. */}
      {spread(spots.map((p) => ({ x: (rect.x + p.x! * rect.w) * zoom, y: (rect.y + p.y! * rect.h) * zoom })), 13).map((shown, i) => {
        const p = spots[i];
        const at = drag?.pin === p.id ? { x: rect.x + drag.x * rect.w, y: rect.y + drag.y * rect.h } : { x: shown.x / zoom, y: shown.y / zoom };
        return mark(p, "spot", style(at.x, at.y));
      })}
      {/* Selected, the name above the card is hidden and they take its place; else they follow the name (MediaNode). */}
      {selected && whole.map((p, i) => mark(p, "whole", style(wholeX(i, whole.length, w * zoom) / zoom, -14 / zoom)))}
    </div>
  );
}

/**
 * Beside the name of a card that is not selected: its whole-card pins and, on a video that shows only
 * its poster (`frames`), the pins of its frames, which have no place on that picture.
 */
export function WholeMarks({ id, pins, frames }: { id: string; pins: Pin[] | undefined; frames: boolean }) {
  const ui = useContext(PinContext);
  const { setNodes, setEdges } = useReactFlow<BoardNode>();
  const whole = (pins ?? []).filter((p) => p.x === undefined || (frames && p.t !== undefined));
  return (
    <>
      {whole.map((p) => (
        <button
          key={p.id}
          type="button"
          tabIndex={-1}
          className={`pin-mark inline ${p.kind} nodrag nopan`}
          aria-label={label(p)}
          onClick={(e) => {
            e.stopPropagation();
            setNodes((ns) => selectOnly(ns, id));
            setEdges((es) => selectOnly(es, null));
            ui.show(id, p.id);
          }}
        >
          <PinSign kind={p.kind} />
        </button>
      ))}
    </>
  );
}
