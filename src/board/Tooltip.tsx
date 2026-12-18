import { useEffect, useRef, useState } from "react";

/**
 * One tooltip for the whole window, in place of the slow native `title` bubble.
 * Any element with `title` gets it: the name, and a shortcut written as a trailing "(X)" shown as a key.
 * The first tooltip waits 450 ms; moving to a neighbour within 600 ms shows the next at once (Figma, Linear).
 * While shown, the element's `title` is parked in `data-tip` so the native bubble never doubles it.
 */
type Tip = { text: string; key?: string; x: number; y: number; below: boolean; warm: boolean };

const FIRST_DELAY = 450;
const WARM_FOR = 600;

export function splitShortcut(raw: string): { text: string; key?: string } {
  const m = /^(.*?)\s*\(([^()]{1,8})\)$/.exec(raw.trim());
  return m ? { text: m[1], key: m[2] } : { text: raw.trim() };
}

export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const target = useRef<HTMLElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const warmUntil = useRef(0);
  /** Pressed: it has done what its tip would say, and its tip would lie over what it opened. Until the pointer leaves it. */
  const pressed = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const restore = () => {
      const el = target.current;
      if (el?.dataset.tip != null) {
        el.setAttribute("title", el.dataset.tip);
        delete el.dataset.tip;
      }
      target.current = null;
    };
    const hide = (warm: boolean) => {
      window.clearTimeout(timer.current);
      if (warm && target.current) warmUntil.current = performance.now() + WARM_FOR;
      restore();
      setTip(null);
    };
    const show = (el: HTMLElement, warm: boolean) => {
      if (!el.isConnected || target.current !== el) return;
      const raw = el.dataset.tip;
      if (!raw) return;
      const r = el.getBoundingClientRect();
      // Controls near the top of the window open their tip below; everything else above.
      const below = r.top < 80;
      setTip({ ...splitShortcut(raw), x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below, warm });
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = (e.target as Element | null)?.closest<HTMLElement>("[title], [data-tip]");
      if (el !== pressed.current) pressed.current = null;
      else if (el) return;
      if (el === target.current) return;
      const wasShowing = target.current != null;
      hide(wasShowing);
      if (!el) return;
      const raw = el.getAttribute("title");
      if (!raw) return;
      el.dataset.tip = raw;
      el.removeAttribute("title");
      target.current = el;
      const warm = performance.now() < warmUntil.current;
      timer.current = window.setTimeout(() => show(el, warm), warm ? 0 : FIRST_DELAY);
    };
    const leaveWindow = (e: PointerEvent) => { if (!e.relatedTarget) hide(true); };
    const down = (e: PointerEvent) => {
      hide(false);
      pressed.current = (e.target as Element | null)?.closest<HTMLElement>("[title], [data-tip]") ?? null;
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") hide(false); };
    const scroll = () => hide(false);
    document.addEventListener("pointerover", over, true);
    document.addEventListener("pointerout", leaveWindow, true);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("wheel", scroll, { passive: true, capture: true });
    return () => {
      hide(false);
      document.removeEventListener("pointerover", over, true);
      document.removeEventListener("pointerout", leaveWindow, true);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("wheel", scroll, true);
    };
  }, []);

  // Kept inside the window: measured after render, then nudged.
  const ref = useRef<HTMLDivElement>(null);
  const [dx, setDx] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || !tip) return setDx(0);
    const r = el.getBoundingClientRect();
    const pad = 8;
    const left = tip.x - r.width / 2;
    const right = tip.x + r.width / 2;
    setDx(left < pad ? pad - left : right > window.innerWidth - pad ? window.innerWidth - pad - right : 0);
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={ref}
      className={`tip${tip.below ? " is-below" : ""}${tip.warm ? " is-warm" : ""}`}
      role="tooltip"
      style={{ left: tip.x + dx, top: tip.y }}
    >
      <span>{tip.text}</span>
      {tip.key && <kbd>{tip.key}</kbd>}
    </div>
  );
}
