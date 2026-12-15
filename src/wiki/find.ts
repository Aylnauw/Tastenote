import { type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, type Panel, showPanel } from "@codemirror/view";
import { nfc } from "../store/text";

// ⌘F in a page. The bar sits at the top of the page; matches are marked, and the one it stands at
// is shown as written where the page draws something else (a table, hidden marks).

export type Hit = { from: number; to: number };

/** Where `query` stands in `text`, letter case and the way Korean is stored aside. */
export function hits(text: string, query: string): Hit[] {
  if (query.trim() === "") return [];
  const forms = [...new Set([nfc(query), query.normalize("NFD")])];
  const re = new RegExp(forms.map((q) => q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "giu");
  return [...text.matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
}

type Finding = { query: string; hits: Hit[]; at: number };

const setFind = StateEffect.define<Finding | null>();

const finding = StateField.define<Finding | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setFind)) v = e.value;
    if (!v || !tr.docChanged || tr.effects.some((e) => e.is(setFind))) return v;
    // Marks put around a syllable being composed would break it: they only move until it is done.
    if (tr.isUserEvent("input.type.compose"))
      return { ...v, hits: v.hits.map((h) => ({ from: tr.changes.mapPos(h.from, 1), to: tr.changes.mapPos(h.to, -1) })).filter((h) => h.from < h.to) };
    const found = hits(tr.state.doc.toString(), v.query);
    return { ...v, hits: found, at: Math.min(v.at, Math.max(0, found.length - 1)) };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => Decoration.set((v?.hits ?? []).map((h, i) => Decoration.mark({ class: i === v!.at ? "cm-hit cm-hit-on" : "cm-hit" }).range(h.from, h.to)))),
    showPanel.compute([f], (s) => (s.field(f) ? bar : null)),
  ],
});

/** The match the bar stands at; its line shows as written. */
export const standing = (state: EditorState): Hit | null => {
  const v = state.field(finding, false);
  return v?.hits[v.at] ?? null;
};

const ICON = { up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", close: "M6 6l12 12M18 6L6 18" };

function bar(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-find";
  dom.setAttribute("role", "search");
  const input = dom.appendChild(document.createElement("input"));
  input.type = "text";
  input.placeholder = "Find in page";
  input.setAttribute("aria-label", "Find in page");
  input.spellcheck = false;
  input.value = view.state.field(finding)?.query ?? "";
  const count = dom.appendChild(document.createElement("small"));
  count.setAttribute("role", "status");
  const button = (label: string, path: string, on: () => void) => {
    const b = dom.appendChild(document.createElement("button"));
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
    b.onclick = on;
    return b;
  };
  const up = button("Previous match", ICON.up, () => step(view, -1));
  const down = button("Next match", ICON.down, () => step(view, 1));
  button("Close", ICON.close, () => closeFind(view));
  input.oninput = () => look(view, input.value);
  dom.onkeydown = (e) => {
    // Enter and Escape that end a Korean syllable are not ours.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") closeFind(view);
    else if (e.key === "Enter" && e.target === input) step(view, e.shiftKey ? -1 : 1);
    else if ((e.metaKey || e.ctrlKey) && e.code === "KeyF") input.select();
    else if ((e.metaKey || e.ctrlKey) && e.code === "KeyG") step(view, e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const tell = () => {
    const v = view.state.field(finding);
    count.textContent = !v || v.query.trim() === "" ? "" : v.hits.length === 0 ? "No match" : `${v.at + 1} of ${v.hits.length}`;
    up.disabled = down.disabled = !v || v.hits.length < 2;
  };
  tell();
  return { dom, top: true, mount: () => input.select(), update: tell };
}

function go(view: EditorView, v: Finding) {
  const hit = v.hits[v.at];
  view.dispatch({ effects: [setFind.of(v), ...(hit ? [EditorView.scrollIntoView(hit.from, { y: "center" })] : [])] });
}

/** New words: from the match nearest after the cursor. */
function look(view: EditorView, query: string) {
  const found = hits(view.state.doc.toString(), query);
  const from = view.state.selection.main.from;
  go(view, { query, hits: found, at: Math.max(0, found.findIndex((h) => h.from >= from)) });
}

function step(view: EditorView, by: 1 | -1) {
  const v = view.state.field(finding, false);
  if (!v || v.hits.length === 0) return;
  go(view, { ...v, at: (v.at + by + v.hits.length) % v.hits.length });
}

export function openFind(view: EditorView): boolean {
  const { main } = view.state.selection;
  const picked = view.state.sliceDoc(main.from, main.to);
  const was = view.state.field(finding, false);
  look(view, picked && !picked.includes("\n") ? picked : (was?.query ?? ""));
  view.dom.querySelector<HTMLInputElement>(".cm-find input")?.select();
  return true;
}

export function closeFind(view: EditorView) {
  const hit = standing(view.state);
  view.dispatch({ effects: setFind.of(null), ...(hit ? { selection: { anchor: hit.from, head: hit.to } } : {}) });
  view.focus();
}

export function find(): Extension {
  return [
    finding,
    EditorView.domEventHandlers({
      compositionend: (_e, view) =>
        void setTimeout(() => {
          const v = view.state.field(finding, false);
          if (!v || view.composing || !view.dom.isConnected) return;
          const found = hits(view.state.doc.toString(), v.query);
          view.dispatch({ effects: setFind.of({ ...v, hits: found, at: Math.min(v.at, Math.max(0, found.length - 1)) }) });
        }, 0),
    }),
    Prec.high(
      keymap.of([
        { key: "Mod-f", run: openFind, preventDefault: true },
        { key: "Mod-g", run: (v) => (v.state.field(finding) ? (step(v, 1), true) : false), shift: (v) => (v.state.field(finding) ? (step(v, -1), true) : false) },
        { key: "Escape", run: (v) => (v.state.field(finding) ? (closeFind(v), true) : false) },
      ]),
    ),
  ];
}
