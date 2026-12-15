import type { Idea } from "./ideas";
import { boardLink, refsIn, refUrl } from "./refLinks";
import { accessOf, linksIn, nameKey, openPageName, pageName, type Wiki } from "./wiki";
import { linesOf, nfc } from "./text";

// Joining pages, boards, cards and ideas (M20). A link is plain text on a page: in its "Related:" line,
// or at the end of an idea. Boards hold none. Pure text to text.

export type IdeaKey = Pick<Idea, "line" | "nth">;
/** What can be joined. */
export type Thing = { kind: "page"; path: string } | { kind: "board"; board: string } | { kind: "card"; board: string; file: string } | { kind: "idea"; idea: IdeaKey & { text: string } };
/** What a link can lead to: everything but an idea, which has no address. */
export type End = { kind: "page"; name: string } | { kind: "board"; board: string } | { kind: "card"; board: string; file: string };
/** A link as it stands in a text. `said`: the words a reader sees. */
export type Link = { end: End; said: string; picture: boolean; start: number; stop: number };

export const thingKey = (t: Thing): string =>
  t.kind === "page" ? `page:${t.path}` : t.kind === "board" ? `board:${t.board}` : t.kind === "card" ? `card:${t.board}/${t.file}` : `idea:${t.idea.nth}\n${t.idea.line}`;

/** The text that leads to `end`. */
export const endText = (end: End): string =>
  end.kind === "page" ? `[[${end.name}]]` : end.kind === "board" ? boardLink(end.board) : `[${cardLabel(end.file)}](${refUrl(end.board, end.file)})`;
const cardLabel = (file: string) => nfc(file).replace(/\.md$/, "").replace(/\[/g, "(").replace(/\]/g, ")").replace(/[\s|`]+/g, " ").trim();

export const sameEnd = (a: End, b: End): boolean =>
  a.kind === "page" ? b.kind === "page" && nameKey(a.name) === nameKey(b.name)
  : a.kind === "board" ? b.kind === "board" && nfc(a.board) === nfc(b.board)
  : b.kind === "card" && nfc(a.board) === nfc(b.board) && nfc(a.file) === nfc(b.file);

/** Every link of a text, in order: to pages, boards and cards. */
export function allLinks(text: string): Link[] {
  const pages = linksIn(text).map((l): Link => {
    const inner = text.slice(l.start + 2, l.end - 2);
    const said = inner.includes("|") ? inner.slice(inner.indexOf("|") + 1).trim() : l.target;
    return { end: { kind: "page", name: l.target }, said: said || l.target, picture: false, start: l.start, stop: l.end };
  });
  const refs = refsIn(text).map((r): Link => ({ end: r.file === null ? { kind: "board", board: r.board } : { kind: "card", board: r.board, file: r.file }, said: r.label, picture: r.picture, start: r.start, stop: r.end }));
  return [...pages, ...refs].sort((a, b) => a.start - b.start);
}

/** `text` as it reads: links by their words, without list marks, ticks and bold. */
export function plain(text: string): string {
  let out = "";
  let at = 0;
  for (const l of allLinks(text)) {
    if (l.start < at) continue;
    out += text.slice(at, l.start) + l.said;
    at = l.stop;
  }
  return (out + text.slice(at)).replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+(?:\[[ xX]\]\s+)?/, "").replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim();
}

const RELATED = /^(?:Related|관련):/;

/** Whether a text has a link to `end`. */
export const leadsTo = (text: string, end: End): boolean => allLinks(text).some((l) => sameEnd(l.end, end));

/** The page with a link to `end` in its "Related:" line; made at the foot when there is none. Unchanged when the page has that link already. */
export function addLink(text: string, end: End): string {
  if (allLinks(text).some((l) => sameEnd(l.end, end))) return text;
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  const at = [...linesOf(text)].filter((r) => !r.code && RELATED.test(r.line)).pop()?.n;
  if (at === undefined) {
    const body = text.replace(/(?:\r?\n)+$/, "");
    const made = `${body}${body === "" ? "" : eol + eol}Related: ${endText(end)}${eol}`;
    // A page that ends inside an open code block has no foot to write on.
    return leadsTo(made, end) ? made : text;
  }
  const lines = text.split("\n");
  const cr = lines[at].endsWith("\r") ? "\r" : "";
  const line = lines[at].trimEnd().replace(/[,.]$/, "");
  lines[at] = `${line}${/:$/.test(line) ? " " : ", "}${endText(end)}${cr}`;
  return lines.join("\n");
}

/**
 * The page without any link to `end`. A link made as one goes whole (in "Related:", a card's picture);
 * one inside a sentence leaves its words.
 */
export function cutLink(text: string, end: End): string {
  let out = text;
  for (const l of allLinks(text).filter((l) => sameEnd(l.end, end)).reverse()) {
    const from = out.lastIndexOf("\n", l.start - 1) + 1;
    const next = out.indexOf("\n", l.stop);
    const to = next < 0 ? out.length : next;
    const [before, after] = [out.slice(from, l.start), out.slice(l.stop, to)];
    // In the list only a link that stands alone between its neighbours is an item; with words around it, it is a sentence.
    const item = RELATED.test(before) && /(?:^[^:]+:|[,;·]|\]\]|\))\s*$/.test(before) && /^\s*(?:[,;·]|!?\[|\.?\s*$)/.test(after);
    if (!item && !l.picture) {
      out = out.slice(0, l.start) + l.said + out.slice(l.stop);
      continue;
    }
    const line = !item ? before + after : /,\s*$/.test(before) ? before.replace(/,\s*$/, "") + after : before + after.replace(/^\s*,\s*/, "");
    const bare = /^\.?$/.test(line.replace(RELATED, "").trim());
    if (!bare) out = out.slice(0, from) + line + out.slice(to);
    else {
      // The line held nothing else: it goes, with the empty one over it.
      const head = out.slice(0, from).replace(/\r?\n\r?\n$/, (m) => m.slice(0, m.indexOf("\n") + 1));
      out = head + out.slice(next < 0 ? to : to + 1);
    }
  }
  return out;
}

/** An idea's words, and the links at its end, which say what it is about. */
export function splitIdea(text: string): { words: string; about: Link[] } {
  const links = allLinks(text);
  let end = text.trimEnd().length;
  const about: Link[] = [];
  for (let i = links.length - 1; i >= 0 && links[i].stop === end; i--) {
    about.unshift(links[i]);
    end = text.slice(0, links[i].start).trimEnd().length;
  }
  return { words: text.slice(0, end), about };
}

export const addToIdea = (text: string, end: End): string => (allLinks(text).some((l) => sameEnd(l.end, end)) ? text : `${text.trimEnd()} ${endText(end)}`);

export function cutFromIdea(text: string, end: End): string {
  const { words, about } = splitIdea(text);
  const tail = about.filter((l) => !sameEnd(l.end, end)).map((l) => text.slice(l.start, l.stop));
  // An idea that was nothing but links keeps the words of the one that goes.
  return [words === "" && tail.length === 0 ? about.map((l) => l.said).join(" ") : cutLink(words, end), ...tail].filter(Boolean).join(" ");
}

/** What a link to `thing` names. */
export const endOf = (thing: Thing): End | null =>
  thing.kind === "page" ? { kind: "page", name: pageName(thing.path) } : thing.kind === "idea" ? null : thing.kind === "board" ? { kind: "board", board: thing.board } : { kind: "card", board: thing.board, file: thing.file };

const writable = (t: Thing) => t.kind === "page" && accessOf(t.path) === "edit" && t.path !== "_index.md";

/** Which of two things a link between them is written on, or why it cannot be. */
export function plan(a: Thing, b: Thing, wiki?: Wiki | null): { on: Thing; end: End } | { no: string } {
  if (thingKey(a) === thingKey(b)) return { no: "That is the same one." };
  if (a.kind === "idea" && b.kind === "idea") return { no: "Two ideas can't be joined. Join both to a page." };
  const [on, to] = a.kind === "idea" ? [a, b] : b.kind === "idea" ? [b, a] : writable(a) ? [a, b] : writable(b) ? [b, a] : [null, null];
  if (!on) return { no: a.kind === "page" || b.kind === "page" ? "Tastenote only reads that page, so it can't hold a link." : "Boards and cards are joined through a page or an idea." };
  if (to.kind === "page" && wiki && wiki.resolve(pageName(to.path)) !== null && wiki.resolve(pageName(to.path)) !== to.path) return { no: `Another page is called ${pageName(to.path)} too, and a link would lead there.` };
  const end = endOf(to)!;
  // A file made by another program may have a name no link can hold: it would lead elsewhere, and never be found again.
  if (!leadsTo(endText(end), end)) return { no: `No link can lead to ${to.kind === "page" ? pageName(to.path) : to.kind === "card" ? to.file : to.kind === "board" ? to.board : ""}: its name has #, |, [ or ] in it.` };
  return { on, end };
}

/**
 * How two things are joined when one is dropped on the other: by a link in a text, by an arrow (two cards
 * of one board), or, with no text to write on, through an idea or a page that leads to both.
 */
export function bondOf(a: Thing, b: Thing, wiki?: Wiki | null): "text" | "arrow" | "through" | { no: string } {
  const p = plan(a, b, wiki);
  if (!("no" in p)) return "text";
  if (thingKey(a) === thingKey(b) || a.kind === "idea" || b.kind === "idea") return p;
  if (a.kind !== "page" && b.kind !== "page" && nfc(a.board) === nfc(b.board)) return a.kind === "card" && b.kind === "card" ? "arrow" : { no: "That card is on the board already." };
  const idea: Thing = { kind: "idea", idea: { line: "", nth: 0, text: "" } };
  for (const t of [a, b]) {
    const way = plan(idea, t, wiki);
    if ("no" in way) return way;
  }
  return "through";
}

/** One text that holds a link between two things. `fixed`: why it cannot be taken out here. */
export type Place = { on: Thing; end: End; lines: string[]; fixed: string | null };

/** The lines of `text` that lead to `end`, as they read. */
const linesWith = (text: string, end: End): string[] => {
  const out = new Map<number, string>();
  for (const l of allLinks(text)) {
    if (!sameEnd(l.end, end)) continue;
    const from = text.lastIndexOf("\n", l.start - 1) + 1;
    const next = text.indexOf("\n", l.stop);
    out.set(from, plain(text.slice(from, next < 0 ? undefined : next)));
  }
  return [...out.values()];
};

/** Everywhere a link between two things is written. */
export function places(wiki: Wiki, a: Thing, b: Thing): Place[] {
  return [[a, b], [b, a]].flatMap(([on, to]): Place[] => {
    const end = endOf(to);
    if (!end || (end.kind === "page" && to.kind === "page" && wiki.resolve(end.name) !== to.path)) return [];
    const text = on.kind === "idea" ? on.idea.text : on.kind === "page" ? wiki.pages.get(on.path)?.text : undefined;
    const lines = text === undefined ? [] : linesWith(text, end);
    if (lines.length === 0) return [];
    const fixed = on.kind === "page" && !writable(on) ? (on.path === "_index.md" ? "The index lists every page, so this one stays." : `Tastenote only reads ${openPageName(on.path)}.`) : null;
    return [{ on, end, lines, fixed }];
  });
}
