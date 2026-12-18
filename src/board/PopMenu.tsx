import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { isolateModalKey } from "./uiState";

export type MenuItem =
  | { label: string; onSelect: () => void; disabled?: boolean; checked?: boolean; hint?: string; danger?: boolean }
  | "sep";

type Props = {
  /** The button the menu hangs from. */
  anchor: DOMRect;
  items: MenuItem[];
  onClose: () => void;
  /** Which edge of the anchor the menu lines up with, and whether it opens above it. */
  align?: "left" | "right";
  above?: boolean;
  label?: string;
};

let closedAt = 0;
/** True for a moment after a menu closed: its own focus return wins over other focus fixes. */
export function menuClosedRecently(): boolean {
  return performance.now() - closedAt < 250;
}

/** A floating menu in the style of the context bar. Closes on Esc, a click elsewhere or a pick; arrows move between items. */
export function PopMenu({ anchor, items, onClose, align = "left", above = false, label }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // Focus goes back to the button that opened the menu, unless a pick moved it somewhere on purpose.
  // Mount-only: `onClose` may change every render, and a re-run must not take the menu's own item as the opener.
  // Read at the first render, before any item takes focus (StrictMode runs effects twice).
  const [opener] = useState(() => {
    const a = document.activeElement;
    return a instanceof HTMLElement && a !== document.body ? a : null;
  });
  useEffect(() => {
    return () => {
      closedAt = performance.now();
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if (now && now !== document.body) return;
        // A menu opened from the board itself (right-click) hands focus to what it acted on.
        const back = opener?.isConnected && opener !== document.body && !opener.matches("main.canvas") ? opener : document.querySelector<HTMLElement>(".react-flow__node.selected, .react-flow__edge.selected") ?? opener;
        if (back?.isConnected) back.focus({ preventScroll: true });
      });
    };
  }, [opener]);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      isolateModalKey(e);
      // Esc and Tab close the menu; focus goes back to its button (as in macOS menus).
      if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); onClose(); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
      const i = btns.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + btns.length) % btns.length;
      btns[next]?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [onClose]);
  // Kept inside the window: a menu that would run off an edge (a right-click near the bottom) moves in.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // offset sizes: the open animation scales the box, so its rect is briefly smaller than the menu.
    const box = el.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = box.left - (w - box.width) * (align === "left" ? 0 : 1);
    const top = box.top - (h - box.height) * (above ? 1 : 0);
    const m = 8;
    const maxTop = window.innerHeight - m - h;
    const maxLeft = window.innerWidth - m - w;
    if (top > maxTop || top < m) {
      el.style.top = `${Math.max(m, Math.min(top, maxTop))}px`;
      el.style.bottom = "auto";
    }
    if (left > maxLeft || left < m) {
      el.style.left = `${Math.max(m, Math.min(left, maxLeft))}px`;
      el.style.right = "auto";
    }
  }, [anchor, align, above]);
  const style: React.CSSProperties = {
    ...(align === "left" ? { left: anchor.left } : { right: window.innerWidth - anchor.right }),
    ...(above ? { bottom: window.innerHeight - anchor.top + 6 } : { top: anchor.bottom + 6 }),
    ...(above ? {} : { "--rise-dir": -1 }),
    transformOrigin: `${align === "left" ? "0" : "100%"} ${above ? "100%" : "0"}`,
  };
  return createPortal(
    <div ref={ref} className="ly-menu pop-menu" role="menu" aria-label={label} style={style}>
      {items.map((it, i) =>
        it === "sep" ? (
          <i key={`sep-${i}`} className="pop-sep" role="separator" />
        ) : (
          <button
            key={it.label}
            type="button"
            role={it.checked === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={it.checked}
            disabled={it.disabled}
            className={it.danger ? "is-danger" : undefined}
            onClick={() => { onClose(); it.onSelect(); }}
          >
            <span className="pop-check">{it.checked && <Icon name="check" />}</span>
            <span className="pop-label">{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
