import type { IconName } from "./icons";
import { MEDIA_ICON } from "./layers";
import type { BoardNode, BoardRef, MediaData } from "./types";
import { plain, splitIdea } from "../store/connect";
import type { Idea } from "../store/ideas";
import { pageName } from "../store/wiki";
import type { Line } from "../store/transcript";
import { byColor, type Look, wantedColor } from "../store/look";
import { lengthText } from "../video/playback";
import { fold } from "../store/text";
import { titleOf } from "../store/md";

export type SearchHit =
  /** `at`: found in what is said, at this time. */
  | { kind: "card"; id: string; icon: IconName; title: string; detail: string; at?: number }
  | { kind: "board"; id: string; icon: IconName; title: string; detail: string }
  | { kind: "page"; id: string; icon: IconName; title: string; detail: string }
  /** A card of a board that is not open. */
  | { kind: "away"; id: string; board: string; file: string; icon: IconName; title: string; detail: string }
  | { kind: "idea"; id: string; idea: Idea; icon: IconName; title: string; detail: string };

/** A link is called what its page is. */
const called = (d: MediaData) => (d.kind === "Link" && titleOf(d.mdText)) || d.name;

function cardText(n: BoardNode): { icon: IconName; title: string; detail: string } | null {
  switch (n.type) {
    case "media":
      return { icon: MEDIA_ICON[n.data.kind], title: called(n.data), detail: [...(n.data.pins ?? []).map((p) => p.text), n.data.reason, n.data.note, n.data.source].filter(Boolean).join(" · ") };
    case "memo":
      return { icon: n.data.look ?? "memo", title: n.data.text, detail: "" };
    case "comment":
      return { icon: "comment", title: n.data.text, detail: [n.data.author, ...(n.data.replies ?? []).map((r) => r.text)].join(" · ") };
    case "page":
      return { icon: "file", title: pageName(n.data.page), detail: "Page on this board" };
    case "frame":
      return { icon: "frame", title: n.data.title, detail: "Frame" };
    default:
      return null;
  }
}

/**
 * Cards on the open board and boards whose text holds every word of the query (case ignored).
 * Title matches come first; a card found only by what is said in it (`said`, per card) comes after
 * the rest, with the line and its time. An empty query lists the other boards only.
 */
export function search(query: string, nodes: BoardNode[], boards: BoardRef[], openBoard: string, limit = 30, said?: ReadonlyMap<string, readonly Line[]>, looks?: ReadonlyMap<string, Look>): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hits: { hit: SearchHit; score: number }[] = [];
  const score = (title: string, detail: string) => {
    const t = fold(title);
    const all = `${t} ${fold(detail)}`;
    if (!words.every((w) => all.includes(w))) return -1;
    return words.every((w) => t.includes(w)) ? (t.startsWith(words[0]) ? 0 : 1) : 2;
  };
  if (words.length > 0) {
    for (const n of nodes) {
      const c = cardText(n);
      if (!c || !c.title.trim()) continue;
      const title = c.title.replace(/\s+/g, " ").trim();
      const s = score(c.title, c.detail);
      if (s >= 0) hits.push({ hit: { kind: "card", id: n.id, ...c, title }, score: s });
      else {
        const line = saidLine(words, said?.get(n.id) ?? []);
        if (line) hits.push({ hit: { kind: "card", id: n.id, icon: c.icon, title, detail: `${lengthText(line.s)} ${line.text}`, at: line.s }, score: 2.5 });
      }
    }
  }
  // A color's name or "#rrggbb" also finds the cards whose picture carries it.
  const color = wantedColor(query);
  if (color && looks) {
    const there = new Set(hits.map((h) => h.hit.id));
    const label = "name" in color ? color.name[0].toUpperCase() + color.name.slice(1) : color.hex;
    for (const s of byColor(color, [...looks].map(([id, look]) => ({ board: "", file: id, picture: "", look })))) {
      const n = nodes.find((x) => x.id === s.file);
      const c = n && cardText(n);
      if (c && !there.has(s.file)) hits.push({ hit: { kind: "card", id: s.file, icon: c.icon, title: c.title, detail: `${label} · ${Math.round(s.share * 100)}%` }, score: 2.7 - s.share / 10 });
    }
  }
  for (const b of boards) {
    if (b.id === openBoard) continue;
    const s = words.length ? score(b.name, "") : 3;
    if (s >= 0) hits.push({ hit: { kind: "board", id: b.id, icon: "board", title: b.name, detail: "Board" }, score: s + 0.5 });
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, limit).map((h) => h.hit);
}

/** Whether what is called so holds every word: such a hit comes before one that is only about it. */
export function isNamed(query: string, hit: SearchHit): boolean {
  const name = fold(hit.kind === "page" ? `${hit.title} ${pageName(hit.id)}` : hit.title);
  return fold(query).split(/\s+/).filter(Boolean).every((w) => name.includes(w));
}

/** Cards of the boards that are not open, by name, pins, notes, address and board; a name that holds every word first. */
export function searchAway(query: string, cards: readonly { board: string; card: MediaData }[], openBoard: string, limit = 20): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return cards
    .filter((c) => c.board !== openBoard)
    .flatMap(({ board, card }) => {
      const name = fold(called(card));
      const all = fold([card.name, board, ...(card.pins ?? []).map((p) => p.text), card.reason, card.note, card.source].filter(Boolean).join(" "));
      if (!words.every((w) => all.includes(w))) return [];
      return [{ score: words.every((w) => name.includes(w)) ? 0 : 1, hit: { kind: "away", id: `${board}/${card.file}`, board, file: card.file, icon: MEDIA_ICON[card.kind], title: called(card), detail: `On ${board}` } as SearchHit }];
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((h) => h.hit);
}

/** Ideas whose words, or what they are about, hold every word; open ones first. */
export function searchIdeas(query: string, ideas: readonly Idea[], limit = 10): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return ideas
    .filter((i) => words.every((w) => fold(plain(i.text)).includes(w)))
    .sort((a, b) => Number(a.done) - Number(b.done))
    .slice(0, limit)
    .map((i) => {
      const { words: said, about } = splitIdea(i.text);
      return { kind: "idea", id: `${i.nth} ${i.line}`, idea: i, icon: "idea", title: plain(said || i.text), detail: ["Idea", ...about.map((l) => l.said)].join(" · ") };
    });
}

/** The line that holds every word; else, when the words are spread over lines, the first that holds the first. */
function saidLine(words: string[], lines: readonly Line[]): Line | undefined {
  const texts = lines.map((l) => fold(l.text));
  const one = texts.findIndex((t) => words.every((w) => t.includes(w)));
  if (one >= 0) return lines[one];
  const all = texts.join(" ");
  return words.every((w) => all.includes(w)) ? lines[texts.findIndex((t) => t.includes(words[0]))] : undefined;
}
