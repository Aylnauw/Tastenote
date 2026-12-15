import { EditorState, type Extension, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, hoverTooltip, keymap, WidgetType } from "@codemirror/view";
import { claudeLines, type PageChange } from "../store/wikiChanges";
import { parseRefUrl } from "../store/refLinks";
import { find, standing } from "./find";
import { lines, type Line, type Span, spans, type Table, tables } from "./preview";
import { RefCard } from "./refCard";
import type { RefLooks } from "./refs";
import { tickAt } from "./typing";

// The page in CodeMirror: the text is the file's markdown, and only how it looks is changed. Markup
// is hidden except on the line being worked on; a table is drawn until the cursor goes into it.

export type Follow = { wiki(target: string, part?: string): void; url(url: string): void };
export type Shown = {
  /** Whether a page answers this link target. */
  has(target: string): boolean;
  readOnly: boolean;
  /** Markers stay as written (the log). */
  raw?: boolean;
  /** The start of the page a link means, for a look at it without leaving; null when there is none. */
  peek?(target: string, part?: string): { name: string; summary: string; text: string } | null;
  /** Where cards of boards are looked up; null while no board folder is open. */
  cards?: RefLooks | null;
  /** Read only without saying so on the page: something else on screen does. */
  noChip?: boolean;
};

/** Claude's changes to the page, for the marks on its lines. */
export const setChanges = StateEffect.define<PageChange[]>();
const changesField = StateField.define<PageChange[]>({
  create: () => [],
  update: (v, tr) => tr.effects.reduce((out, e) => (e.is(setChanges) ? e.value : out), v),
});

class Badge extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-claude-badge";
    el.textContent = "C";
    el.title = "Claude wrote this";
    el.setAttribute("aria-label", "Claude wrote this");
    return el;
  }
}

/** A grey ground under each line Claude wrote that nobody has changed since, one badge per run of them. */
const marks = StateField.define<DecorationSet>({
  create: (state) => claudeMarks(state),
  update(deco, tr) {
    if (tr.effects.some((e) => e.is(setChanges))) return claudeMarks(tr.state);
    if (!tr.docChanged) return deco;
    return tr.isUserEvent("input.type.compose") || tr.state.field(changesField).length === 0 ? deco.map(tr.changes) : claudeMarks(tr.state);
  },
  provide: (f) => EditorView.decorations.from(f),
});

function claudeMarks(state: EditorState): DecorationSet {
  const changes = state.field(changesField, false) ?? [];
  if (changes.length === 0) return Decoration.none;
  const out: Range<Decoration>[] = [];
  let last = -2;
  for (const n of claudeLines(changes, state.doc.toString())) {
    if (n >= state.doc.lines) break;
    const line = state.doc.line(n + 1);
    if (line.text.trim() === "") continue;
    out.push(Decoration.line({ class: "cm-claude" }).range(line.from));
    if (n !== last + 1) out.push(Decoration.widget({ widget: new Badge(), side: -1 }).range(line.from));
    last = n;
  }
  return Decoration.set(out, true);
}

/** Sent when the set of pages changes, so missing links are drawn anew. */
export const setShown = StateEffect.define<Shown>();
const setFocus = StateEffect.define<boolean>();

const shownField = StateField.define<Shown>({
  create: () => ({ has: () => true, readOnly: true }),
  update: (v, tr) => tr.effects.reduce((out, e) => (e.is(setShown) ? e.value : out), v),
});
const focusField = StateField.define<boolean>({
  create: () => false,
  update: (v, tr) => tr.effects.reduce((out, e) => (e.is(setFocus) ? e.value : out), v),
});

class Mark extends WidgetType {
  constructor(readonly text: string, readonly cls: string) {
    super();
  }
  eq(o: Mark) {
    return o.text === this.text && o.cls === this.cls;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = this.cls;
    el.textContent = this.text;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}

/** A task's box: a click ticks it. */
class Tick extends WidgetType {
  constructor(readonly on: boolean, readonly readOnly: boolean) {
    super();
  }
  eq(o: Tick) {
    return o.on === this.on && o.readOnly === this.readOnly;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = this.on ? "cm-tick is-on" : "cm-tick";
    el.setAttribute("role", "checkbox");
    el.setAttribute("aria-checked", String(this.on));
    el.setAttribute("aria-label", this.on ? "Done" : "To do");
    if (this.readOnly) el.setAttribute("aria-disabled", "true");
    else el.title = "⌘L";
    el.innerHTML = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.6 7.2l2.3 2.3 4.5-5"/></svg>';
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

function linkAttrs(s: Span, has: boolean): Record<string, string> {
  if (s.kind !== "wiki") return { class: "cm-ln", "data-url": s.url! };
  const to = { "data-wiki": s.target!, ...(s.part ? { "data-part": s.part } : {}) };
  return has ? { class: "cm-ln", ...to } : { class: "cm-ln cm-no", ...to, title: "No page yet" };
}

/** A table cell's text with its markup drawn (cells hold links and emphasis). */
function cell(el: HTMLElement, text: string, shown: Shown) {
  const list = spans(text);
  // In a cell a card of a board is its name, as a link.
  for (const s of list) if (s.kind === "ref") s.hide = [[s.from, s.from + 2], [s.from + 2 + s.label!.length, s.to]];
  const hidden = list.flatMap((s) => s.hide);
  const cuts = [...new Set([0, text.length, ...list.flatMap((s) => [s.from, s.to, ...s.hide.flat()])])].sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    if (hidden.some(([x, y]) => x <= a && b <= y)) continue;
    const span = document.createElement("span");
    span.textContent = text.slice(a, b);
    const classes: string[] = [];
    for (const s of list) {
      if (s.from > a || s.to < b) continue;
      if (s.kind === "wiki" || s.kind === "link" || s.kind === "ref") {
        const { class: cls, ...attrs } = linkAttrs(s, s.kind !== "wiki" || shown.has(s.target!));
        classes.push(cls);
        for (const [k, v] of Object.entries(attrs)) span.setAttribute(k, v);
      } else classes.push(`cm-${s.kind}`);
    }
    span.className = classes.join(" ");
    el.append(span);
  }
}

class TableView extends WidgetType {
  constructor(readonly table: Table, readonly shown: Shown) {
    super();
  }
  eq(o: TableView) {
    return o.shown === this.shown && JSON.stringify(o.table.rows) === JSON.stringify(this.table.rows);
  }
  toDOM() {
    const el = document.createElement("table");
    el.className = "cm-table";
    this.table.rows.forEach((row, i) => {
      const tr = el.appendChild(document.createElement("tr"));
      for (const text of row) cell(tr.appendChild(document.createElement(i === 0 ? "th" : "td")), text, this.shown);
    });
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

const hide = Decoration.replace({});

class Lock extends WidgetType {
  constructor(readonly top: boolean) {
    super();
  }
  eq(o: Lock) {
    return o.top === this.top;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = this.top ? "cm-lock cm-lock-top" : "cm-lock";
    el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11h10v9H7zM9 11V8a3 3 0 016 0v3"/></svg>Read only';
    return el;
  }
}

/** Lines the cursor or a selection touches, and the one a search stands at; their markup shows. */
function activeRanges(state: EditorState): { from: number; to: number }[] {
  const hit = standing(state);
  const found = hit ? [{ from: state.doc.lineAt(hit.from).from, to: state.doc.lineAt(hit.to).to }] : [];
  if (state.field(shownField).readOnly || !state.field(focusField)) return found;
  return [...found, ...state.selection.ranges.map((r) => ({ from: state.doc.lineAt(r.from).from, to: state.doc.lineAt(r.to).to }))];
}

function lineClass(l: Line): string {
  switch (l.kind) {
    case "h1":
    case "h2":
    case "h3":
    case "h4":
      return `cm-${l.kind}`;
    case "li":
    case "task":
    case "num":
      return `cm-item cm-d${Math.min(Math.floor(l.indent / 2), 3)}${l.checked ? " cm-done" : ""}`;
    case "fence":
    case "code":
      return "cm-codeblock";
    default:
      return `cm-${l.kind}`;
  }
}

function build(state: EditorState): DecorationSet {
  const text = state.doc.toString();
  const shown = state.field(shownField);
  const active = activeRanges(state);
  const isActive = (from: number, to: number) => active.some((a) => a.from <= to && from <= a.to);
  const list = lines(text);
  const out: Range<Decoration>[] = [];
  // Drawn tables stand for their lines.
  const drawn = tables(list, text).filter((t) => !isActive(t.from, t.to));
  for (const t of drawn) out.push(Decoration.replace({ widget: new TableView(t, shown), block: true }).range(t.from, t.to));
  let chip = shown.readOnly && !shown.noChip;
  for (const l of list) {
    if (drawn.some((t) => t.from <= l.from && l.to <= t.to)) continue;
    const on = isActive(l.from, l.to);
    out.push(Decoration.line({ class: lineClass(l) }).range(l.from));
    const at = l.from + l.indent;
    const end = at + l.marker;
    // The log keeps its list marks as written; headings still read as headings.
    if (l.marker > 0 && !on && !(shown.raw && !/^h\d$/.test(l.kind))) {
      if (l.kind === "li") out.push(Decoration.replace({ widget: new Mark("•", "cm-bullet") }).range(at, end));
      else if (l.kind === "task") out.push(Decoration.replace({ widget: new Tick(l.checked === true, shown.readOnly) }).range(at, end));
      else if (l.kind !== "num") out.push(hide.range(at, end));
    } else if (l.marker > 0 && on) out.push(Decoration.mark({ class: /^(li|task|num)$/.test(l.kind) ? "cm-mark cm-lead" : "cm-mark" }).range(at, end));
    if (l.kind === "hr" && !on && l.to > l.from) out.push(Decoration.replace({ widget: new Mark("", "cm-rule") }).range(l.from, l.to));
    if (l.kind === "code" || l.kind === "fence" || l.kind === "hr") continue;
    // Link targets are read from the whole line, markers included: offsets stay the line's.
    for (const s of spans(text.slice(l.from, l.to))) {
      const [from, to] = [l.from + s.from, l.from + s.to];
      if (from < end) continue;
      if (s.kind === "ref") {
        const at = parseRefUrl(s.url!);
        if (!at?.file) continue;
        const widget = new RefCard(s.url!, at.board, at.file, s.label!, shown.cards ?? null);
        if (on) out.push(Decoration.mark({ class: "cm-mark cm-ref-raw" }).range(from, to), Decoration.widget({ widget, side: 1 }).range(to));
        else out.push(Decoration.replace({ widget }).range(from, to));
        continue;
      }
      if (s.kind === "wiki" || s.kind === "link") {
        const [a, b] = [l.from + s.hide[0][1], l.from + s.hide[1][0]];
        const attrs = linkAttrs(s, s.kind === "link" || shown.has(s.target!));
        if (b > a) out.push(Decoration.mark({ class: attrs.class, attributes: attrs }).range(a, b));
      } else out.push(Decoration.mark({ class: `cm-${s.kind}` }).range(from, to));
      for (const [a, b] of s.hide) {
        if (b <= a) continue;
        out.push(on ? Decoration.mark({ class: "cm-mark" }).range(l.from + a, l.from + b) : hide.range(l.from + a, l.from + b));
      }
    }
    if (chip && l.kind === "h1") {
      out.push(Decoration.widget({ widget: new Lock(false), side: 1 }).range(l.to));
      chip = false;
    }
  }
  if (chip) out.push(Decoration.widget({ widget: new Lock(true), side: -1 }).range(0));
  return Decoration.set(out, true);
}

const preview = StateField.define<DecorationSet>({
  create: build,
  update(deco, tr) {
    // While Korean is being composed nothing is redrawn around the cursor, or the syllable breaks.
    if (tr.isUserEvent("input.type.compose")) return deco.map(tr.changes);
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setShown) || e.is(setFocus)) || standing(tr.startState) !== standing(tr.state)) return build(tr.state);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The link under `pos`, for the keyboard. */
function linkAt(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos);
  return spans(line.text).find((s) => (s.kind === "wiki" || s.kind === "link" || s.kind === "ref") && line.from + s.from <= pos && pos <= line.from + s.to);
}

const PEEK_LINES = 7;

/** A look at the page under the pointer's link: its name, its summary and how it starts. */
const peek = hoverTooltip(
  (view, pos) => {
    const s = linkAt(view.state, pos);
    const shown = view.state.field(shownField);
    const page = s?.kind === "wiki" ? shown.peek?.(s.target!, s.part) : null;
    if (!s || !page || view.composing) return null;
    const line = view.state.doc.lineAt(pos);
    return {
      pos: line.from + s.from,
      end: line.from + s.to,
      create() {
        const dom = document.createElement("div");
        dom.className = "cm-peek";
        dom.appendChild(document.createElement("b")).textContent = page.name;
        if (page.summary) dom.appendChild(document.createElement("p")).textContent = page.summary;
        const body = document.createElement("div");
        const list = lines(page.text).filter((l) => !["blank", "meta", "h1", "fence", "hr", "table"].includes(l.kind));
        for (const l of list.slice(0, PEEK_LINES)) {
          const row = body.appendChild(document.createElement("div"));
          row.className = /^h\d$/.test(l.kind) ? "cm-peek-h" : ["li", "task", "num"].includes(l.kind) ? "cm-peek-li" : "";
          cell(row, page.text.slice(l.from + l.indent + (l.kind === "num" ? 0 : l.marker), l.to), shown);
        }
        if (list.length > 0) dom.appendChild(body);
        return { dom };
      },
    };
  },
  { hoverTime: 450 },
);

export function pageExtensions(follow: Follow, shown: Shown): Extension {
  return [
    shownField.init(() => shown),
    focusField,
    preview,
    find(),
    peek,
    changesField,
    marks,
    EditorView.lineWrapping,
    EditorView.focusChangeEffect.of((_s, focusing) => setFocus.of(focusing)),
    // ⌘Enter follows the link the cursor is in.
    keymap.of([
      {
        key: "Mod-Enter",
        run(view) {
          const s = linkAt(view.state, view.state.selection.main.head);
          if (!s) return false;
          if (s.kind === "wiki") follow.wiki(s.target!, s.part);
          else follow.url(s.url!);
          return true;
        },
      },
    ]),
    EditorView.domEventHandlers({
      // The markup around a composed syllable was left alone; it is drawn now.
      compositionend(_e, view) {
        setTimeout(() => view.dom.isConnected && view.dispatch({ effects: setFocus.of(view.hasFocus) }), 0);
        return false;
      },
      mousedown(e, view) {
        const box = (e.target as HTMLElement).closest(".cm-tick");
        if (box && e.button === 0) {
          e.preventDefault();
          const spec = view.state.readOnly || view.composing ? null : tickAt(view.state, view.posAtDOM(box));
          if (spec) view.dispatch(spec);
          return true;
        }
        const el = (e.target as HTMLElement).closest<HTMLElement>("[data-wiki], [data-url]");
        if (!el || e.button !== 0) return false;
        // On the line being edited a click places the cursor; ⌘-click follows.
        if (!el.closest(".cm-table, .cm-ref") && view.contentDOM.contains(el)) {
          const at = view.posAtDOM(el);
          if (activeRanges(view.state).some((a) => a.from <= at && at <= a.to) && !e.metaKey) return false;
        }
        e.preventDefault();
        if (el.dataset.wiki !== undefined) follow.wiki(el.dataset.wiki, el.dataset.part);
        else follow.url(el.dataset.url!);
        return true;
      },
    }),
  ];
}
