import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { isNamed, search, searchAway, searchIdeas, type SearchHit } from "./search";
import type { BoardNode, BoardRef } from "./types";
import type { Line } from "../store/transcript";
import { type Look, wantedColor } from "../store/look";
import { isComposingKey, isolateModalKey } from "./uiState";
import { searchPages, type Wiki } from "../store/wiki";
import { plain } from "../store/connect";
import { type Idea, ideasPath } from "../store/ideas";
import { type OpenPage, searchOpen } from "../live/opened";
import type { RefChoice, RefLooks } from "../wiki/refs";

type Props = {
  nodes: BoardNode[];
  boards: BoardRef[];
  openBoard: string;
  /** The wiki's pages, once it is open. */
  wiki: Wiki | null;
  /** A page is showing: pages come first. */
  onPage: boolean;
  onPick: (hit: SearchHit) => void;
  onClose: () => void;
  /** What is said on each card that has a transcript. */
  said?: ReadonlyMap<string, readonly Line[]>;
  /** What each card's picture looks like, once `onColor` has asked for it. */
  looks?: ReadonlyMap<string, Look>;
  onColor?: () => void;
  ideas?: readonly Idea[];
  /** The cards of every board, read when the dialog opens. */
  cards?: RefLooks | null;
  /** The pages open on the boards: listed first, and before anything is typed. */
  open?: readonly OpenPage[];
};

const NONE: readonly OpenPage[] = [];

/** ⌘K: find a card (name, pin, memo, comment) on any board, an idea, a board or a page. */
export function SearchDialog({ nodes, boards, openBoard, wiki, onPage, onPick, onClose, said, looks, onColor, ideas = [], cards, open = NONE }: Props) {
  const [away, setAway] = useState<RefChoice[]>([]);
  useEffect(() => {
    let live = true;
    void cards?.all().then((c) => live && setAway(c), (e: unknown) => console.error("could not read the other boards", e));
    return () => {
      live = false;
    };
  }, [cards]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const hits = useMemo(() => {
    // The open board is found too: it may be behind a page or the graph.
    const here = search(query, nodes, boards, query.trim() || onPage ? "" : openBoard, 30, said, looks);
    // The ideas are found one by one, not as the page they are written on.
    const found = wiki ? searchPages(wiki, query, 20).filter((p) => p.named || p.path !== ideasPath(wiki)) : [];
    const pages = (named: boolean) => found.filter((p) => p.named === named).map((p): SearchHit => ({ kind: "page", id: p.path, icon: "file", title: p.title, detail: `Page · ${plain(p.line).replace(/^[-*>#\s]+(\[[ x]\] )?/, "") || p.path}` }));
    const things = [...here, ...searchIdeas(query, ideas), ...searchAway(query, away, openBoard)];
    // What is named so comes before a page that only mentions it.
    const live = searchOpen(query, open);
    const listed = new Set(live.map((h) => `${h.kind} ${h.id}`));
    const all = onPage ? [...pages(true), ...things, ...pages(false)] : [...things, ...pages(true), ...pages(false)];
    const rest = all.filter((h) => !listed.has(`${h.kind} ${h.id}`));
    return [...live, ...rest.filter((h) => isNamed(query, h)), ...rest.filter((h) => !isNamed(query, h))];
  }, [query, nodes, boards, openBoard, wiki, onPage, said, looks, ideas, away, open]);
  const picture = pictureOf(hits[active], nodes, away);
  const asksColor = !!wantedColor(query);
  useEffect(() => {
    if (asksColor) onColor?.();
  }, [asksColor]);
  const listRef = useRef<HTMLUListElement>(null);
  // Closing without a pick puts focus back where it was (the Search button or a card); a pick moves it on purpose.
  const [opener] = useState(() => {
    const a = document.activeElement;
    return a instanceof HTMLElement && a !== document.body ? a : null;
  });
  useEffect(() => () => {
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (opener?.isConnected && (!now || now === document.body)) opener.focus({ preventScroll: true });
    });
  }, [opener]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const pick = (h: SearchHit | undefined) => {
    if (!h) return;
    onClose();
    onPick(h);
  };
  return createPortal(
    <div className="search-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {/* A click anywhere in the dialog (icon, hint, list padding) keeps focus in the field, so typing and Esc still work. */}
      <div className={open.length > 0 ? "search has-look" : "search"} role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(e) => { if (!(e.target as Element).closest("input")) e.preventDefault(); }}>
        <div className="search-field">
          <Icon name="search" />
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-list"
            aria-activedescendant={hits[active] ? `search-${active}` : undefined}
            placeholder={wiki ? "Search cards, notes, ideas, boards and pages" : "Search cards, notes and boards"}
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              isolateModalKey(e);
              if (isComposingKey(e.nativeEvent)) return;
              if (e.key === "Escape") { e.preventDefault(); onClose(); }
              // The field is the dialog's only stop; Tab stays in it (arrows move through the results).
              if (e.key === "Tab") e.preventDefault();
              else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(hits.length - 1, a + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); pick(hits[active]); }
            }}
          />
          <kbd>esc</kbd>
        </div>
        <div className="search-body">
        <ul id="search-list" ref={listRef} className="search-list" role="listbox">
          {hits.map((h, i) => (
            <li
              key={`${h.kind}-${h.id}`}
              id={`search-${i}`}
              data-i={i}
              role="option"
              aria-selected={i === active}
              className={i === active ? "is-active" : undefined}
              onPointerMove={() => setActive(i)}
              onClick={() => pick(h)}
            >
              <Icon name={h.icon} />
              <span className="search-title">{h.title}</span>
              {h.detail && <span className="search-detail">{h.detail}</span>}
            </li>
          ))}
          {hits.length === 0 && <li className="search-empty">{query.trim() ? "Nothing matches." : wiki ? "Type to find cards, notes, ideas, boards and pages." : "Type to find cards, notes and boards."}</li>}
        </ul>
        {open.length > 0 && <div className="search-look" aria-hidden="true">{picture && <img key={picture} src={picture} alt="" />}</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** What the card a result stands for looks like. */
function pictureOf(hit: SearchHit | undefined, nodes: BoardNode[], away: RefChoice[]): string {
  if (hit?.kind === "card") {
    const n = nodes.find((x) => x.id === hit.id);
    return n?.type === "media" ? n.data.src : "";
  }
  return hit?.kind === "away" ? (away.find((c) => c.board === hit.board && c.card.file === hit.file)?.card.src ?? "") : "";
}
