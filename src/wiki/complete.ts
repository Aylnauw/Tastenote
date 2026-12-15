// The lists that come up while a page is written: pages after "[[", headings after "#", cards after "![".

import { type Completion, type CompletionContext, startCompletion } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { headingsIn } from "../store/mentions";
import { refText } from "../store/refLinks";
import { fold, nfc } from "../store/text";
import type { Wiki } from "../store/wiki";
import { nameProblem } from "../store/wikiEdit";
import type { RefLooks } from "./refs";

// What stands before the cursor when a list of choices comes up.
const LINK_START = /\[\[[^[\]\n|#]*$/;
const PART_START = /\[\[([^[\]\n|#]+)#([^[\]\n|]*)$/;
const CARD_START = /!\[[^\]\n]*$/;

/**
 * Keeps the list of pages up while a Korean syllable is being composed. WebKit moves the selection
 * with every step of it, which the editor takes for the cursor leaving, and closes the list.
 */
export function suggestWhileComposing(): Extension {
  let wait: ReturnType<typeof setTimeout> | undefined;
  return EditorView.updateListener.of((u) => {
    if (!u.docChanged || !u.view.composing) return;
    const at = u.state.selection.main.head;
    const line = u.state.doc.lineAt(at);
    const typed = line.text.slice(0, at - line.from);
    if (![LINK_START, PART_START, CARD_START].some((re) => re.test(typed))) return;
    clearTimeout(wait);
    wait = setTimeout(() => u.view.dom.isConnected && startCompletion(u.view), 60);
  });
}

/** Pages to link to after "[[": those whose name or summary holds what was typed, and making one. */
export function linkCompletions(index: () => Wiki | null, self: string, create: (name: string) => void) {
  return (ctx: CompletionContext) => {
    const closed = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === "]]";
    /** Puts `name` in and closes the link; "]]" that is there already is used. */
    const put = (name: string) => (view: EditorView, _c: Completion, from: number, to: number) =>
      view.dispatch({ changes: { from, to: closed ? to + 2 : to, insert: `${name}]]` }, selection: { anchor: from + name.length + 2 }, userEvent: "input.complete" });
    const before = ctx.matchBefore(LINK_START);
    const wiki = index();
    const part = wiki && !before ? ctx.matchBefore(PART_START) : null;
    if (wiki && part) {
      // After "#": the headings of the page named before it.
      const [, name, typed] = PART_START.exec(part.text)!;
      const page = wiki.pages.get(wiki.resolve(name.trim()) ?? "");
      const q = fold(typed).trim();
      const options: Completion[] = headingsIn(page?.text ?? "")
        .filter((h) => h.level > 1 && !/[|\]#[]/.test(h.text) && fold(h.text).includes(q))
        .slice(0, 12)
        .map((h) => ({ label: h.text, type: "part", apply: put(h.text) }));
      return options.length > 0 ? { from: part.from + part.text.indexOf("#") + 1, options, filter: false } : null;
    }
    if (!before || !wiki) return null;
    const typed = before.text.slice(2);
    const q = fold(typed).trim();
    const found = [...wiki.pages.values()]
      .filter((p) => p.path.startsWith("wiki/") && p.path !== self)
      .map((p) => {
        const name = p.name.toLowerCase();
        return { p, score: q === "" ? 1 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : fold(p.summary).includes(q) ? 2 : -1 };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score || a.p.name.localeCompare(b.p.name))
      .slice(0, 8);
    const options: Completion[] = found.map(({ p }) => ({ label: p.name, type: "page", apply: put(p.name) }));
    if (q !== "" && nameProblem(typed, wiki) === null) {
      const name = nfc(typed.trim());
      options.push({
        label: `Create page “${name}”`,
        type: "new",
        apply(view, c, from, to) {
          put(name)(view, c, from, to);
          create(name);
        },
      });
    }
    return { from: before.from + 2, options, filter: false };
  };
}

/** Cards of every board after "![": by name, board or pin; a look at each beside the list. */
export function cardCompletions(cards: () => RefLooks | null) {
  return async (ctx: CompletionContext) => {
    const before = ctx.matchBefore(CARD_START);
    const looks = cards();
    if (!before || !looks) return null;
    const words = fold(before.text.slice(2)).split(/\s+/).filter(Boolean);
    const all = await looks.all();
    if (ctx.aborted) return null;
    const options: Completion[] = all
      .map((c) => ({ c, name: fold(c.card.name), rest: fold(`${c.board} ${c.card.pins?.map((p) => p.text).join(" ") ?? ""}`) }))
      .filter((x) => words.every((w) => x.name.includes(w) || x.rest.includes(w)))
      .sort((a, b) => Number(words.every((w) => b.name.includes(w))) - Number(words.every((w) => a.name.includes(w))))
      .slice(0, 30)
      .map(({ c }) => ({
        label: c.card.name,
        detail: c.board,
        type: `card cm-opt-${c.card.kind.toLowerCase()}`,
        apply(view, _c, from, to) {
          const insert = refText(c.board, c.card.file);
          // The "![" and what was typed after it give way; so does a "]" the keyboard may have added.
          const end = view.state.sliceDoc(to, to + 1) === "]" ? to + 1 : to;
          view.dispatch({ changes: { from: from - 2, to: end, insert }, selection: { anchor: from - 2 + insert.length }, userEvent: "input.complete" });
        },
        info: c.card.src
          ? () => {
              const img = document.createElement("img");
              img.src = c.card.src;
              img.alt = "";
              return img;
            }
          : undefined,
      }));
    return { from: before.from + 2, options, filter: false };
  };
}
