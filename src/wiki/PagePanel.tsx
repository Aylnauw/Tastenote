import { useEffect, useMemo, useState } from "react";
import { Icon } from "../board/icons";
import type { BoardFs } from "../store/fs";
import { whenText } from "../board/uiState";
import { type PageChange, pageChangeTitle, replacedText, undoText } from "../store/wikiChanges";
import { cardsOf } from "./actions";
import type { WikiData } from "./useWiki";
import { headingsIn, unlinked } from "../store/mentions";
import { openPageName } from "../store/wiki";
import { jumpTo } from "./jump";
import type { Thing } from "../store/connect";
import { type Idea, ideasPath } from "../store/ideas";
import { refsIn } from "../store/refLinks";
import { ConnectButton, ConnectionRow, IdeaRows, ideasAbout } from "./Connections";
import type { Connect } from "./useConnect";
import { nfc } from "../store/text";

type Props = {
  wiki: WikiData;
  path: string;
  onOpenPage: (path: string) => void;
  onCreate: (name: string) => void;
  boards: BoardFs | null;
  onOpenBoard: (name: string) => void;
  /** What Claude did to this page, newest first. */
  changes: PageChange[];
  onUndo: (c: PageChange) => void;
  /** Turns a page's first mention of this one into a link. */
  onLink: (from: string) => void;
  ideas: readonly Idea[];
  connect: Connect | null;
  onGo: (to: Thing) => void;
  onConnect: (from: Thing) => void;
};

const when = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** The right panel of an open page: what links here, what it links to, where the file is. */
export function PagePanel({ wiki, path, onOpenPage, onCreate, boards, onOpenBoard, changes, onUndo, onLink, ideas, connect, onGo, onConnect }: Props) {
  // Which boards show this page; looked up again when the page or the wiki changes.
  const [on, setOn] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    if (boards) void cardsOf(boards, path).then((m) => live && setOn([...m.keys()]), () => {});
    return () => {
      live = false;
    };
  }, [boards, path, wiki.index]);
  const page = wiki.index?.pages.get(path);
  const text = page?.text ?? "";
  const outline = useMemo(() => {
    const seen = new Map<string, number>();
    return headingsIn(text).map((h) => {
      const nth = seen.get(h.text) ?? 0;
      seen.set(h.text, nth + 1);
      return { ...h, nth };
    }).filter((h) => h.level > 1);
  }, [text]);
  const named = useMemo(() => (wiki.index ? unlinked(wiki.index, path) : []), [wiki.index, path]);
  if (!page) return <aside className="right" />;
  const index = wiki.index!;
  const readOnly = page.access === "read";
  const to = [...new Set(page.links.flatMap((t) => index.resolve(t) ?? []))].filter((p) => p !== path);
  const broken = [...new Set(index.broken(path))];
  const me: Thing = { kind: "page", path };
  const row = (p: string) => <ConnectionRow key={p} thing={{ kind: "page", path: p }} title={openPageName(p)} tip={p} of={me} wiki={index} connect={connect} onGo={() => onOpenPage(p)} />;
  // The ideas are on a page of their own, which links to all they are about: they are listed as ideas instead.
  const own = ideasPath(index);
  const about = path === own ? [] : ideasAbout(ideas, me);
  const from = index.backlinks(path).filter((p) => p !== own || path === own);
  const boardsHere = [...new Set([...on.map(nfc), ...refsIn(text).map((r) => r.board)])];
  const folder = path.slice(0, path.lastIndexOf("/"));
  return (
    <aside className="right">
      <div className="insp-kicker">Page</div>
      <div className="insp-name">{path.slice(path.lastIndexOf("/") + 1)}</div>
      {readOnly && <p className="pp-note">{path === "log.md" ? "Claude Code and the wrap skill add to this page. Tastenote only reads it." : "Tastenote only reads this page."}</p>}
      <div className="pp-scroll">
        {outline.length > 1 && (
          <nav className="pp-outline" aria-label="Outline">
            <div className="insp-label">Outline</div>
            {outline.map((h) => (
              <button key={h.at} type="button" className="pp-row" style={{ paddingLeft: 6 + Math.min(h.level - 2, 3) * 12 }} title={h.text} onClick={() => jumpTo(path, { part: h.text, nth: h.nth })}>
                <span>{h.text}</span>
              </button>
            ))}
          </nav>
        )}
        {!readOnly && <div className="insp-label">Linked from</div>}
        {/* Pages before the read-only places. */}
        {!readOnly && [...from].sort((a, b) => Number(index.pages.get(a)!.access === "read") - Number(index.pages.get(b)!.access === "read")).map(row)}
        {!readOnly && from.length === 0 && <p className="pp-note">No page links here yet.</p>}
        {named.length > 0 && <div className="insp-label">Named without a link</div>}
        {named.map((m) => (
          <div key={m.path} className="pp-named">
            <button type="button" className="pp-said" title={m.path} onClick={() => onOpenPage(m.path)}>
              <span>{openPageName(m.path)}</span>
              <small>{m.line.replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")}</small>
            </button>
            <button type="button" className="cl-undo" aria-label={`Link from ${openPageName(m.path)}`} onClick={() => onLink(m.path)}>Link</button>
          </div>
        ))}
        {(to.length > 0 || broken.length > 0) && <div className="insp-label">Links to</div>}
        {to.map(row)}
        {broken.map((t) => (
          <button key={t} type="button" className="pp-row is-missing" title="No page yet. Click to make it." onClick={() => onCreate(t)}>
            <Icon name="plus" />
            <span>{t}</span>
          </button>
        ))}
        {boardsHere.length > 0 && <div className="insp-label">Boards</div>}
        {boardsHere.map((b) => (
          <ConnectionRow key={b} thing={{ kind: "board", board: b }} title={b} tip={on.includes(b) ? `This page is a card on ${b}` : `This page leads to ${b}`} of={me} wiki={index} connect={connect} onGo={() => onOpenBoard(b)} />
        ))}
        {about.length > 0 && <div className="insp-label">Ideas</div>}
        <IdeaRows ideas={about} of={me} wiki={index} connect={connect} onGo={onGo} />
        {connect && path !== "_index.md" && <ConnectButton onClick={() => onConnect(me)} />}
        {!readOnly && (
          <>
            <div className="insp-label">File</div>
            <dl className="facts">
              <dt>Folder</dt>
              <dd>{folder || "wiki root"}</dd>
              <dt>Updated</dt>
              <dd>{when(wiki.mtimes.get(path) ?? 0)}</dd>
            </dl>
            {changes.length > 0 && (
              <section className="cl" aria-label="Claude's changes">
                <h3 className="insp-label">Claude's changes</h3>
                <ul className="cl-list">
                  {changes.slice(0, 10).map((c) => {
                    const undone = undoText(c, page.text);
                    return (
                      <li key={c.id}>
                        <div>
                          <p className="cl-what">{pageChangeTitle(c).replace(/^Claude (.)/, (_, x: string) => x.toUpperCase())}</p>
                          {replacedText(c) && <p className="cl-was pp-was"><span>Before: </span>{replacedText(c)}</p>}
                          <time className="cl-when" dateTime={c.at}>{whenText(c.at)}</time>
                        </div>
                        {undone.next === page.text ? (
                          <span className="cl-done" title={undone.kept ? "You changed it since, so it stays" : undefined}>{undone.kept ? "Kept" : "Undone"}</span>
                        ) : (
                          <button type="button" className="cl-undo" aria-label={`Undo: ${pageChangeTitle(c)}`} onClick={() => onUndo(c)}>Undo</button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
