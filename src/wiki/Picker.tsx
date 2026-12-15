import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../board/icons";
import { isComposingKey, isolateModalKey } from "../board/uiState";

export type PickRow = { key: string; icon: IconName; title: string; detail: string; pick: () => void };

type Props = {
  /** What it is, for a screen reader, and what the field asks for. */
  label: string;
  placeholder: string;
  icon: IconName;
  rowsFor: (query: string) => PickRow[];
  onClose: () => void;
};

/** A field and what its words find: one thing is picked, or the dialog is left. */
export function Picker({ label, placeholder, icon, rowsFor, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rows = rowsFor(query);
  useEffect(() => setActive(0), [query]);
  const list = useRef<HTMLUListElement>(null);
  // The keyboard goes back to where it was, unless what was picked took it.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null));
  useEffect(() => () => {
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (opener?.isConnected && (!now || now === document.body)) opener.focus({ preventScroll: true });
    });
  }, [opener]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const pick = (i: number) => {
    const r = rows[i];
    if (!r) return;
    onClose();
    r.pick();
  };
  return createPortal(
    <div className="search-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="search" role="dialog" aria-modal="true" aria-label={label} onMouseDown={(e) => { if (!(e.target as Element).closest("input")) e.preventDefault(); }}>
        <div className="search-field">
          <Icon name={icon} />
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="picker-list"
            aria-activedescendant={rows[active] ? `picker-${active}` : undefined}
            placeholder={placeholder}
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              isolateModalKey(e);
              if (isComposingKey(e.nativeEvent)) return;
              if (e.key === "Escape") { e.preventDefault(); onClose(); }
              else if (e.key === "Tab") e.preventDefault();
              else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); pick(active); }
            }}
          />
          <kbd>esc</kbd>
        </div>
        <ul id="picker-list" ref={list} className="search-list" role="listbox">
          {rows.map((r, i) => (
            <li key={r.key} id={`picker-${i}`} data-i={i} role="option" aria-selected={i === active} className={i === active ? "is-active" : undefined} onPointerMove={() => setActive(i)} onClick={() => pick(i)}>
              <Icon name={r.icon} />
              <span className="search-title">{r.title}</span>
              {r.detail && <span className="search-detail">{r.detail}</span>}
            </li>
          ))}
          {rows.length === 0 && <li className="search-empty">Nothing matches.</li>}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
