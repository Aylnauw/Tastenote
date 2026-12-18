import { type RefObject, useEffect, useMemo, useRef } from "react";

/** A short rest between two strokes on the trackpad keeps the layer. */
const REST_MS = 250;

/**
 * Gives the board a layer of its own while it is panned or zoomed. The app's web view (WebKit) otherwise paints every
 * picture again for each step: on 300 items 228 ms a frame at p95, with the layer 40 (2026-12-17, Polish_handoff.md).
 * Only while it moves: a layer that stays is drawn at the size it had, so a board zoomed in would be blurred.
 */
export function useMovingLayer(canvas: RefObject<HTMLElement | null>) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return useMemo(() => {
    const set = (v: string) => canvas.current?.querySelector<HTMLElement>(".react-flow__viewport")?.style.setProperty("will-change", v);
    return {
      start() {
        clearTimeout(timer.current);
        set("transform");
      },
      end() {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => set("auto"), REST_MS);
      },
    };
  }, [canvas]);
}
