import { useState } from "react";
import { Icon } from "../board/icons";
import type { OpenPage } from "./opened";

/** The left panel's list of the pages that are open, on every board. */
export function OpenPages({ pages, selected, onPick }: { pages: OpenPage[]; selected: string[]; onPick(p: OpenPage): void }) {
  const [open, setOpen] = useState(true);
  if (pages.length === 0) return null;
  return (
    <section className="open-pages" aria-label="Open pages">
      <button type="button" className="side-h open-pages-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Open pages</span>
        <em>{pages.length}</em>
      </button>
      {open && pages.map((p) => {
        const sel = p.id !== null && selected.includes(p.id);
        return (
          <div key={p.key} className={sel ? "ly is-sel" : "ly"}>
            <button type="button" className="ly-main" aria-pressed={sel} title={p.title} onClick={() => onPick(p)}>
              {p.src ? <img src={p.src} alt="" /> : <Icon name="link" />}
              <span>{p.title}</span>
              {p.id === null && <em>{p.board}</em>}
            </button>
          </div>
        );
      })}
    </section>
  );
}
