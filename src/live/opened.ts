// The pages that are open on the boards: every link card shown as its living page.

import type { BoardNode, MediaData } from "../board/types";
import type { SearchHit } from "../board/search";
import { fold } from "../store/text";
import { titleOf } from "../store/md";
import { siteOf } from "../web/address";
import type { PageState } from "../web/host";
import { isLivePage, keyOf, shownOf } from "./live";

/** `id`: its card, when it is on the board that is open. */
export type OpenPage = { key: string; board: string; id: string | null; file: string; title: string; site: string; src: string };

const pageOf = (board: string, id: string | null, d: MediaData, now?: PageState): OpenPage => {
  const site = siteOf((!shownOf(d).video && now?.url) || d.source || "");
  return { key: id ? keyOf(board, id, d) : `${board}/${d.file}`, board, id, file: d.file, title: now?.title || titleOf(d.mdText) || site || d.name, site, src: d.src };
};

/** Those of the open board first, as they lie from left to right; then the other boards', by board. */
export function openPages(board: string, nodes: readonly BoardNode[], away: readonly { board: string; card: MediaData }[], now: Record<string, PageState>, live = isLivePage): OpenPage[] {
  const here = nodes.flatMap((n) => (n.type === "media" && live(n.data) ? [n] : []));
  here.sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
  const seen = new Set<string>();
  const there = away.filter((c) => c.board !== board && live(c.card) && !seen.has(`${c.board}/${c.card.file}`) && seen.add(`${c.board}/${c.card.file}`));
  there.sort((a, b) => a.board.localeCompare(b.board));
  return [...here.map((n) => pageOf(board, n.id, n.data, now[keyOf(board, n.id, n.data)])), ...there.map((c) => pageOf(c.board, null, c.card))];
}

/** The open pages that hold every word in their title, site or board; all of them for no words. */
export function searchOpen(query: string, pages: readonly OpenPage[]): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return pages.filter((p) => words.every((w) => fold(`${p.title} ${p.site} ${p.board}`).includes(w))).map((p): SearchHit => {
    const about = { icon: "link" as const, title: p.title, detail: `Open page · ${p.site}${p.id ? "" : ` · ${p.board}`}` };
    return p.id ? { kind: "card", id: p.id, ...about } : { kind: "away", id: `${p.board}/${p.file}`, board: p.board, file: p.file, ...about };
  });
}
