import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useInternalNode, useNodes, useReactFlow, useViewportStore } from "@xyflow/react";
import { thumbSize } from "../geometry";
import { focusSoon } from "../focusSoon";
import { Icon } from "../icons";
import { SlideThumb } from "../SlideThumb";
import { motion } from "../dom";
import { isComposingKey } from "../uiState";
import { pinTimeText } from "../model/pins";
import type { MediaData } from "../types";
import { placeCard } from "./place";
import { kindName } from "./PinMarks";
import { PinContext } from "./usePins";

const W = 248; // .pin-card width
const TOOLBAR = 72; // kept free at the foot of the board for the toolbar
const SCRUB = 22; // a video's timeline under its picture

/** The open pin, on the board beside its picture (placeCard), so the picture stays in view. `onDone`: Enter, Esc, close or delete. */
export function PinCard({ onDone }: { onDone: (node: string) => void }) {
  const ui = useContext(PinContext);
  const open = ui.open;
  const node = useInternalNode(open?.node ?? "");
  const [tx, ty, zoom] = useViewportStore((s) => s.transform);
  const nodes = useNodes();
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const area = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [boxH, setBoxH] = useState(150);
  const { setViewport } = useReactFlow();
  const moved = useRef<string | null>(null);
  const key = open ? `${open.node}/${open.pin ?? `new/${open.x}/${open.y}/${open.t}`}` : null;
  // At once, so no first letter is lost; again shortly after where the webview was not ready yet.
  useLayoutEffect(() => {
    if (!key) return;
    area.current?.focus({ preventScroll: true });
    area.current?.setSelectionRange(area.current.value.length, area.current.value.length);
    return focusSoon(() => area.current);
  }, [key]);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [open?.text, key]);
  // A press anywhere else saves what is written: nothing typed is lost by clicking away.
  useEffect(() => {
    if (!key) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".pin-card")) ui.commit();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [key, ui.commit]);

  useLayoutEffect(() => {
    if (box.current) setBoxH(box.current.offsetHeight);
  });

  // Where it goes: needed again by the effect that moves the board when no side has room.
  let spot: ReturnType<typeof placeCard> | null = null;
  if (open && node) {
    const data = node.data as MediaData;
    const size = thumbSize(data);
    const pic = { x: node.internals.positionAbsolute.x * zoom + tx, y: node.internals.positionAbsolute.y * zoom + ty, w: size.w * zoom, h: size.h * zoom };
    const css = getComputedStyle(document.querySelector("main.canvas") ?? document.body);
    const [pl, pr] = ["--pl", "--pr"].map((v) => parseFloat(css.getPropertyValue(v)) || 0);
    const room = { x: pl + 8, y: 8, w: width - pl - pr - 16, h: height - TOOLBAR - 8 };
    // The other cards and notes, so a free side is taken first. A frame is ground, not something to cover.
    const others = nodes
      .filter((n) => n.id !== open.node && n.type !== "frame" && n.parentId !== open.node)
      .map((n) => ({ x: (n.parentId ? (nodes.find((f) => f.id === n.parentId)?.position.x ?? 0) : 0) + n.position.x, y: (n.parentId ? (nodes.find((f) => f.id === n.parentId)?.position.y ?? 0) : 0) + n.position.y, w: n.measured?.width ?? 0, h: n.measured?.height ?? 0 }))
      .map((r) => ({ x: r.x * zoom + tx, y: r.y * zoom + ty, w: r.w * zoom, h: r.h * zoom }));
    spot = placeCard({ ...pic, h: pic.h + (data.play ? SCRUB * zoom : 0) }, pic.y + (open.y ?? 0) * pic.h, room, { w: W, h: boxH }, others);
  }
  const pan = spot?.pan;
  useEffect(() => {
    // Once for a card: a board the user pans afterwards is left where they put it.
    if (!key || !pan || (pan.x === 0 && pan.y === 0) || moved.current === key) return;
    moved.current = key;
    void setViewport({ x: tx + pan.x, y: ty + pan.y, zoom }, { duration: motion(200) });
  }, [key, pan?.x, pan?.y, tx, ty, zoom, setViewport]);

  if (!open || !node || !spot) return null;
  // While the board is on its way the card already stands where it will be right.
  const moving = moved.current !== key;
  const x = spot.x + (moving ? spot.pan.x : 0);
  const y = spot.y + (moving ? spot.pan.y : 0);

  const done = (f: () => void) => {
    f();
    onDone(open.node);
  };
  return (
    <div
      ref={box}
      className="pin-card nodrag nopan nowheel"
      role="dialog"
      aria-label={open.pin === null ? "New pin" : "Pin"}
      style={{ left: x, top: y }}
      onKeyDown={(e) => {
        const composing = isComposingKey(e.nativeEvent);
        if (e.key === "Escape" && !composing) {
          e.preventDefault();
          e.stopPropagation();
          done(ui.cancel);
        }
        if (e.key !== "Tab" && !e.metaKey && !e.ctrlKey) e.stopPropagation();
      }}
    >
      <div className="pin-card-row">
        <div className="pin-seg" role="radiogroup" aria-label="Steal or Skip">
          <SlideThumb selector="button.on" tone={open.kind} />
          {(["steal", "skip"] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={open.kind === k} className={open.kind === k ? `on ${k}` : k} onClick={() => ui.setKind(k)}>
              {kindName(k)}
            </button>
          ))}
        </div>
        <div className="pin-card-btns">
          {open.pin !== null && (
            <button type="button" className="pin-icbtn del" title="Delete" aria-label="Delete pin" onClick={() => done(() => ui.remove(open.node, open.pin!))}>
              <Icon name="trash" />
            </button>
          )}
          <button type="button" className="pin-icbtn" title="Close" aria-label="Close" onClick={() => done(ui.commit)}>
            <Icon name="close" />
          </button>
        </div>
      </div>
      <textarea
        ref={area}
        className="pin-field"
        rows={1}
        value={open.text}
        placeholder={open.kind === "steal" ? "What to take" : "What to avoid"}
        aria-label="Pin text, Enter to save, Tab to switch Steal or Skip, Esc to cancel"
        onChange={(e) => ui.type(e.target.value)}
        onKeyDown={(e) => {
          if (isComposingKey(e.nativeEvent)) {
            e.stopPropagation();
            return;
          }
          if (e.key === "Tab" && !e.shiftKey) {
            e.preventDefault();
            ui.setKind(open.kind === "steal" ? "skip" : "steal");
          } else if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            done(ui.commit);
          }
        }}
      />
      <div className="pin-card-row pin-quiet">
        <span>{open.t !== undefined ? `at ${pinTimeText(open.t)}` : open.x !== undefined ? "on this spot" : "on the whole card"}</span>
        <span>{open.pin === null ? "Enter saves, Tab switches" : "Enter saves"}</span>
      </div>
    </div>
  );
}
