import { EditorSelection, type EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { type Line, lines, spans } from "./preview";

// What the page's editor does for a person writing: lists go on and indent, tasks tick, words turn
// bold or italic. Each step is a function of the state, so it is one ⌘Z and can be tested alone.

const LIST = new Set<Line["kind"]>(["li", "task", "num"]);
const STEP = 2;

const lineOf = (list: Line[], pos: number) => list.find((l) => l.from <= pos && pos <= l.to)!;
const markerOf = (state: EditorState, l: Line) => state.sliceDoc(l.from + l.indent, l.from + l.indent + l.marker);

/** Enter at a list item or a quote: the next one begins; on an empty one the list ends, a level at a time. */
export function enter(state: EditorState): TransactionSpec | null {
  const r = state.selection.main;
  if (state.selection.ranges.length > 1 || !r.empty) return null;
  const list = lines(state.doc.toString());
  const l = lineOf(list, r.head);
  if (!LIST.has(l.kind) && l.kind !== "quote") return null;
  const body = l.from + l.indent + l.marker;
  if (r.head < body) return null;
  if (state.sliceDoc(body, l.to).trim() === "") {
    const out = outdentOf(state, l);
    if (out && LIST.has(l.kind)) return { changes: out, userEvent: "delete.dedent" };
    return { changes: { from: l.from, to: l.to }, userEvent: "delete" };
  }
  const indent = state.sliceDoc(l.from, l.from + l.indent);
  const mark = markerOf(state, l);
  const changes: { from: number; to: number; insert: string }[] = [];
  let next: string;
  if (l.kind === "num") {
    const [, n, sep] = /^(\d+)([.)])/.exec(mark)!;
    next = `${Number(n) + 1}${sep} `;
    // The items after it count on.
    let want = Number(n) + 1;
    for (const s of list.slice(list.indexOf(l) + 1)) {
      if (s.indent > l.indent) continue;
      const num = s.kind === "num" && s.indent === l.indent ? /^\d+/.exec(markerOf(state, s))![0] : null;
      if (num === null || Number(num) !== want) break;
      changes.push({ from: s.from + s.indent, to: s.from + s.indent + num.length, insert: String(++want) });
    }
  } else next = l.kind === "quote" ? "> " : l.kind === "task" ? `${mark[0]} [ ] ` : `${mark[0]} `;
  const insert = `\n${indent}${next}`;
  return { changes: [{ from: r.head, to: r.head, insert }, ...changes], selection: EditorSelection.cursor(r.head + insert.length), scrollIntoView: true, userEvent: "input" };
}

function outdentOf(state: EditorState, l: Line) {
  const lead = /^(\t| {1,2})/.exec(state.sliceDoc(l.from, l.from + l.indent))?.[0];
  return lead ? { from: l.from, to: l.from + lead.length } : null;
}

/** The lines the selection touches. */
function touched(state: EditorState): Line[] {
  const list = lines(state.doc.toString());
  return list.filter((l) => state.selection.ranges.some((r) => l.from <= r.to && r.from <= l.to && (r.empty || l.from < r.to || l.from === r.from)));
}

/** Tab and Shift-Tab on list items. An item goes at most a level under the one above it. Null where there is no list, so Tab moves on. */
export function indent(state: EditorState, by: 1 | -1): TransactionSpec | null {
  const at = touched(state).filter((l) => LIST.has(l.kind));
  if (at.length === 0) return null;
  if (by < 0) return { changes: at.flatMap((l) => outdentOf(state, l) ?? []), userEvent: "delete.dedent" };
  const list = lines(state.doc.toString());
  const above = list[list.findIndex((l) => l.from === at[0].from) - 1];
  if (!above || !LIST.has(above.kind) || above.indent < at[0].indent) return {};
  return { changes: at.map((l) => ({ from: l.from, insert: " ".repeat(STEP) })), userEvent: "input.indent" };
}

/** A line becomes a task; a task is ticked, or not. */
export function toggleTask(state: EditorState): TransactionSpec | null {
  const at = touched(state).filter((l, _i, all) => ["li", "task", "num", "p"].includes(l.kind) || (l.kind === "blank" && all.length === 1));
  if (at.length === 0) return null;
  const tasks = at.filter((l) => l.kind === "task");
  if (tasks.length === at.length) {
    const on = tasks.some((l) => !l.checked);
    return { changes: tasks.filter((l) => l.checked !== on).map((l) => tick(state, l)), userEvent: "input" };
  }
  const changes = at.filter((l) => l.kind !== "task").map((l) => ({ from: l.from + l.indent, to: l.from + l.indent + l.marker, insert: "- [ ] " }));
  const set = state.changes(changes);
  return { changes: set, selection: state.selection.map(set, 1), userEvent: "input" };
}

function tick(state: EditorState, l: Line) {
  const at = l.from + l.indent + markerOf(state, l).indexOf("[") + 1;
  return { from: at, to: at + 1, insert: l.checked ? " " : "x" };
}

/** The task on the line at `pos`, ticked or unticked. */
export function tickAt(state: EditorState, pos: number): TransactionSpec | null {
  const l = lineOf(lines(state.doc.toString()), pos);
  return l.kind === "task" ? { changes: tick(state, l), userEvent: "input" } : null;
}

const stars = (s: string, fromEnd: boolean) => (fromEnd ? /\**$/ : /^\**/).exec(s)![0].length;

/** The code, links and cards of a line, which marks go around and never into. */
const wholes = (state: EditorState, l: Line) =>
  spans(state.sliceDoc(l.from, l.to)).flatMap((s) => (["code", "wiki", "link", "ref"].includes(s.kind) ? [{ from: l.from + s.from, to: l.from + s.to }] : []));

/** Puts `mark` around what is selected, or around the word at the cursor, or takes it off again. */
export function emphasise(state: EditorState, mark: "**" | "*"): TransactionSpec | null {
  const main = state.selection.main;
  const n = mark.length;
  const has = (count: number) => (n === 2 ? count >= 2 : count === 1 || count >= 3);
  // Right after "**word**" the cursor is still at that word.
  const wordAt = (pos: number) => wholes(state, lineOf(lines(state.doc.toString()), pos)).find((s) => s.from < pos && pos < s.to) ?? state.wordAt(pos) ?? (state.sliceDoc(pos - n, pos) === mark ? state.wordAt(pos - n) : null);
  if (state.selection.ranges.length === 1 && main.empty) {
    if (!wordAt(main.head)) {
      if (state.sliceDoc(main.head - n, main.head) === mark && state.sliceDoc(main.head, main.head + n) === mark)
        return { changes: { from: main.head - n, to: main.head + n }, userEvent: "delete" };
      return { changes: { from: main.head, insert: mark + mark }, selection: EditorSelection.cursor(main.head + n), userEvent: "input" };
    }
  }
  const list = lines(state.doc.toString());
  const changes: { from: number; to?: number; insert?: string }[] = [];
  for (const r of state.selection.ranges) {
    const word = r.empty ? wordAt(r.head) : null;
    const [a, b] = word ? [word.from, word.to] : [r.from, r.to];
    for (const l of list) {
      if (l.to < a || l.from > b || ["code", "fence", "table", "hr", "blank"].includes(l.kind)) continue;
      let [from, to] = [Math.max(a, l.from + l.indent + l.marker), Math.min(b, l.to)];
      if (to <= from) continue;
      for (const s of wholes(state, l)) if (s.from < to && from < s.to) [from, to] = [Math.min(from, s.from), Math.max(to, s.to)];
      const text = state.sliceDoc(from, to);
      from += text.length - text.trimStart().length;
      to -= text.length - text.trimEnd().length;
      if (to <= from) continue;
      const inner = state.sliceDoc(from, to);
      const [left, right] = [stars(state.sliceDoc(l.from, from), true), stars(state.sliceDoc(to, l.to), false)];
      if (has(left) && has(right)) changes.push({ from: from - n, to: from }, { from: to, to: to + n });
      else if (inner.length > 2 * n && has(stars(inner, false)) && has(stars(inner, true))) changes.push({ from, to: from + n }, { from: to - n, to });
      else changes.push({ from, insert: mark }, { from: to, insert: mark });
    }
  }
  if (changes.length === 0) return null;
  const set = state.changes(changes);
  // What was selected stays selected, without the marks.
  const ranges = state.selection.ranges.map((r) => (r.empty ? EditorSelection.cursor(set.mapPos(r.head, 1)) : EditorSelection.range(set.mapPos(r.from, 1), set.mapPos(r.to, -1))));
  return { changes: set, selection: EditorSelection.create(ranges, state.selection.mainIndex), userEvent: "input" };
}

/** A web address pasted over words becomes their link. */
export function linkOver(state: EditorState, pasted: string): TransactionSpec | null {
  const url = pasted.trim();
  const r = state.selection.main;
  if (state.selection.ranges.length > 1 || r.empty || !/^https?:\/\/\S+$/.test(url)) return null;
  const text = state.sliceDoc(r.from, r.to);
  if (/[[\]\n]/.test(text) || /^\s|\s$/.test(text) || /^https?:/.test(text)) return null;
  const l = lineOf(lines(state.doc.toString()), r.from);
  if (["code", "fence"].includes(l.kind) || wholes(state, l).some((s) => s.from < r.to && r.from < s.to)) return null;
  const insert = `[${text}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
  return { changes: { from: r.from, to: r.to, insert }, selection: EditorSelection.cursor(r.from + insert.length), userEvent: "input.paste" };
}

const run = (f: (state: EditorState) => TransactionSpec | null) => (view: EditorView) => {
  // A syllable being composed takes the key itself.
  if (view.composing || view.state.readOnly) return false;
  const spec = f(view.state);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
};

export function typing(): Extension {
  return [
    keymap.of([
      { key: "Enter", run: run(enter) },
      { key: "Tab", run: run((s) => indent(s, 1)), shift: run((s) => indent(s, -1)) },
      { key: "Mod-b", run: run((s) => emphasise(s, "**")), preventDefault: true },
      { key: "Mod-i", run: run((s) => emphasise(s, "*")), preventDefault: true },
      { key: "Mod-l", run: run(toggleTask), preventDefault: true },
    ]),
    EditorView.domEventHandlers({
      paste(e, view) {
        const spec = view.state.readOnly ? null : linkOver(view.state, e.clipboardData?.getData("text/plain") ?? "");
        if (!spec) return false;
        e.preventDefault();
        view.dispatch(spec);
        return true;
      },
    }),
  ];
}
