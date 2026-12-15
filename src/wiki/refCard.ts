import { EditorView, WidgetType } from "@codemirror/view";
import type { MediaData } from "../board/types";
import type { RefLook, RefLooks } from "./refs";

const ICON: Record<MediaData["kind"] | "gone", string> = {
  Video: "M3.5 5.5h17v13h-17zM10 9v6l5-3z",
  Audio: "M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4",
  Image: "M3.5 5.5h17v13h-17zM3.5 15.5l5-4.5 4 3.5 3-2.5 4.5 3.5M15.5 9.2h.01",
  PSD: "M3.5 5.5h17v13h-17zM3.5 15.5l5-4.5 4 3.5 3-2.5 4.5 3.5M15.5 9.2h.01",
  AI: "M3.5 5.5h17v13h-17zM3.5 15.5l5-4.5 4 3.5 3-2.5 4.5 3.5M15.5 9.2h.01",
  Link: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  gone: "M6.5 6.5l11 11M17.5 6.5l-11 11",
};
const icon = (kind: keyof typeof ICON) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[kind]}"/></svg>`;

/** The size a picture is drawn at: the same height for all, so a row of them sits on one line. */
const HEIGHT = 132;
export const widthOf = (ar: number): number => Math.round(Math.max(84, Math.min(248, HEIGHT / (ar > 0 ? ar : 0.75))));

/** "2 steal, 1 skip"; empty without pins. */
export function pinsText(card: MediaData): string {
  const n = (kind: "steal" | "skip") => card.pins?.filter((p) => p.kind === kind).length ?? 0;
  return [n("steal") > 0 && `${n("steal")} steal`, n("skip") > 0 && `${n("skip")} skip`].filter(Boolean).join(", ");
}

/** A card of a board in a page. It draws itself anew when its board changes; the page's text has no part in that. */
export class RefCard extends WidgetType {
  constructor(readonly url: string, readonly board: string, readonly file: string, readonly label: string, readonly looks: RefLooks | null) {
    super();
  }
  eq(o: RefCard) {
    return o.url === this.url && o.label === this.label && o.looks === this.looks;
  }
  get estimatedHeight() {
    return -1;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-ref";
    el.dataset.url = this.url;
    el.setAttribute("role", "link");
    let drawn = "";
    const draw = () => {
      const look: RefLook = this.looks?.look(this.board, this.file) ?? { state: "wait" };
      const key = look.state === "ok" ? `${look.card.src} ${look.card.ar} ${look.card.kind} ${pinsText(look.card)}` : look.state;
      if (key === drawn) return;
      drawn = key;
      this.fill(el, look);
      view.requestMeasure();
    };
    draw();
    (el as HTMLElement & { cmStop?: () => void }).cmStop = this.looks?.on(draw);
    return el;
  }
  destroy(dom: HTMLElement) {
    (dom as HTMLElement & { cmStop?: () => void }).cmStop?.();
  }
  ignoreEvent() {
    return false;
  }

  private fill(el: HTMLElement, look: RefLook) {
    const card = look.state === "ok" ? look.card : null;
    const gone = look.state === "noBoard" || look.state === "noCard";
    const name = this.label || this.file.replace(/\.md$/, "");
    const pins = card ? pinsText(card) : "";
    const why = look.state === "noBoard" ? `There is no board “${this.board}”` : look.state === "noCard" ? `No longer on ${this.board}` : "";
    el.classList.toggle("is-gone", gone);
    el.classList.toggle("is-plain", gone || (card !== null && !card.src));
    el.title = gone ? why : `${this.board}: ${this.file.replace(/\.md$/, "")}`;
    el.setAttribute("aria-label", `${name}, ${gone ? why : `on board ${this.board}${pins ? `, ${pins}` : ""}`}`);
    el.replaceChildren();
    if (!gone && (card === null || card.src)) {
      const pic = el.appendChild(document.createElement("span"));
      pic.className = "cm-ref-pic";
      pic.style.width = `${widthOf(card?.ar ?? 0.75)}px`;
      if (card) {
        const img = pic.appendChild(document.createElement("img"));
        img.alt = "";
        img.draggable = false;
        img.decoding = "async";
        img.onerror = () => {
          pic.innerHTML = icon(card.kind);
          pic.classList.add("is-icon");
        };
        img.src = card.src;
        // The name gets some room under a narrow picture.
        el.style.width = `${Math.max(160, widthOf(card.ar))}px`;
      }
    } else {
      el.style.width = "";
      el.insertAdjacentHTML("beforeend", icon(gone ? "gone" : card!.kind));
    }
    const text = el.appendChild(document.createElement("span"));
    text.className = "cm-ref-text";
    text.appendChild(document.createElement("span")).textContent = name;
    if (pins || why) text.appendChild(document.createElement("small")).textContent = why || pins;
  }
}
