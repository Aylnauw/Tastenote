import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction, useEffect, useMemo, useRef, useState } from "react";
import type { Edge } from "@xyflow/react";
import { focusSoon } from "../board/dom";
import type { Rect } from "../board/geometry";
import { nodeRect } from "../board/model/rects";
import { webPanelWidth } from "../board/panelSizes";
import type { BoardNode } from "../board/types";
import { isHttpUrl } from "../ingest/rules";
import { openInBrowser } from "../openInBrowser";
import type { BoardFs } from "../store/fs";
import type { BoardState } from "../store/live";
import type { Cards } from "../store/sync";
import { samePage } from "./address";
import { pageMarkdown } from "./extract";
import { type PageState, webHost } from "./host";
import { addPage, cardOfPage } from "./pageCard";
import { SAVED_DIR } from "./saved";
import { shotOf, worthKeeping } from "./sites";
import { onCard, pictured, picturedByPanel } from "./usePageCards";
import type { PanelActions, ShownPage } from "./WebPanel";

/** The card the browsing started at, and its address. `asked` counts the openings, so the same tab can be asked for again. */
type Opened = { id: string; file: string; url: string; /** `url` is not the card's own page but one it was browsed on to. */ moved: boolean; tab: "page" | "text"; asked: number };
/** A page looked at this long is kept; one clicked through is not. */
const DWELL = 1200;
const FOLLOW_KEY = "tastenote.web.follow";
const readFollow = () => {
  try {
    return localStorage.getItem(FOLLOW_KEY) !== "off";
  } catch {
    return true;
  }
};

/** What the Save media window is asked to save, and the card it came from. */
export type MediaAsk = { url: string; origin: string; title: string; picture: string };

type Opts = {
  fs: BoardFs | null;
  board: string;
  canvasEl: RefObject<HTMLElement | null>;
  nodes: BoardNode[];
  latest: MutableRefObject<BoardState>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  /** Puts something in the cards that came from outside: no step of ⌘Z. */
  applyCards(cards: Cards): void;
  /** Names of the folder's files that are not on the board. */
  loose: () => string[];
  /** A wiki page or an older version takes the window: the panel goes. */
  away: boolean;
  /** Puts the open wiki page away first; false when it has to stay. Null when none is open. */
  closePage: (() => Promise<boolean>) | null;
  clearOfPanel(rect: Rect): void;
  notice(text: string): void;
  /** Null when media cannot be saved here. */
  saveMedia: ((ask: MediaAsk) => void) | null;
};

/** The web panel beside the board: the page of a link card, and what can be taken from it. */
export function useWebPanel(opts: Opts) {
  const { fs, board, canvasEl, nodes, latest, setNodes, setEdges, applyCards, away, clearOfPanel, notice, saveMedia } = opts;
  const [opened, setOpened] = useState<Opened | null>(null);
  const [at, setAt] = useState<ShownPage | null>(null);
  const [width, setWidth] = useState(webPanelWidth);
  const shown = opened && !away && webHost() ? opened : null;
  /** Cards that are getting their first picture, or got it. */
  const picturing = useRef(new Set<string>());

  /** Pages opened from links in the panel become cards by themselves, each joined to the page it was opened from. */
  const [follow, setFollowing] = useState(readFollow);
  const setFollow = (on: boolean) => {
    setFollowing(on);
    try {
      localStorage.setItem(FOLLOW_KEY, on ? "on" : "off");
    } catch {
      // Kept until the app is closed.
    }
  };
  /** Where the browsing is: the card of the page shown last, the pages seen since the panel opened, and how deep. */
  const trail = useRef({ from: "", at: "", depth: 0, seen: [] as { url: string; id: string }[] });
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settle.current), [shown?.id]);

  useEffect(() => {
    const fit = () => setWidth(webPanelWidth());
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  useEffect(() => {
    if (away) setOpened(null);
  }, [away]);

  // The saved text of the page the panel shows.
  const [text, setText] = useState<string | null>(null);
  const textCard = shown ? cardOfPage(nodes, shown.id, at?.url ?? shown.url, at?.moved ?? shown.moved) : null;
  const textName = textCard?.data.saved?.md ?? null;
  useEffect(() => {
    setText(null);
    if (!fs || textName === null) return;
    let live = true;
    fs.readText(`${board}/${SAVED_DIR}/${textName}`).then((t) => live && setText(t), (e: unknown) => console.error("could not read the saved text", e));
    return () => {
      live = false;
    };
  }, [fs, board, textName]);

  /** `at`: the page the card was browsed on to, opened instead of its own. */
  const open = (id: string, tab: "page" | "text" = "page", at?: string) => {
    const n = latest.current.nodes.find((x) => x.id === id);
    if (n?.type !== "media" || n.data.kind !== "Link" || !n.data.source || !isHttpUrl(n.data.source) || !webHost()) return;
    // One thing at a time beside the board: the page is put away first.
    if (now.current.closePage) return void now.current.closePage().then((left) => left && setTimeout(() => open(id, tab, at), 0));
    // The same card again keeps the page it is on; only the tab is asked for.
    const same = opened?.id === id && (tab === "text" || samePage(opened.url, at ?? n.data.source)) ? opened : null;
    if (!same) setAt(null);
    setOpened({ id, file: n.data.file, url: same?.url ?? at ?? n.data.source, moved: same?.moved ?? at !== undefined, tab, asked: (opened?.asked ?? 0) + 1 });
    // The panel must not cover the card it was opened from.
    clearOfPanel(nodeRect(latest.current.nodes, id));
  };
  const now = useRef({ ...opts, open, shown, follow });
  now.current = { ...opts, open, shown, follow };

  /** The page as the panel shows it becomes the card's picture. */
  const picture = async (file: string, url: string, title: string | null) => {
    const host = webHost();
    if (!host || !fs) return;
    await host.picture(board, file, url);
    // The same name, new bytes: the address changes so the picture is read again.
    const src = `${fs.fileUrl(`${board}/.thumbs/${file}.png`)}?v=${Date.now()}`;
    applyCards(onCard(file, (d) => pictured(d, src, title ?? "")));
  };
  const pictureOrLog = (file: string, url: string, title: string | null) =>
    void picture(file, url, title).catch((e: unknown) => console.error("could not picture the page", e));

  /** The card the next page hangs from: the last page's, or the one the panel was opened from when that is gone. */
  const parent = (from: Opened) => (trail.current.from === from.id && latest.current.nodes.some((n) => n.id === trail.current.at) ? trail.current.at : from.id);

  const followed = (card: Opened, s: PageState) => {
    if (trail.current.from !== card.id) trail.current = { from: card.id, at: card.id, depth: 0, seen: [] };
    const t = trail.current;
    const deeper = s.depth > t.depth;
    const before = t.seen.find((x) => samePage(x.url, s.url));
    // Still waiting for this page: only its title changed.
    if (!before && s.depth === t.depth && s.canBack) return;
    t.depth = s.depth;
    clearTimeout(settle.current);
    if (!s.canBack || before) {
      t.at = before?.id ?? card.id;
      return;
    }
    if (!deeper || !worthKeeping(s.url)) return;
    settle.current = setTimeout(() => {
      void webHost()?.state().then((page) => {
        const cur = now.current;
        if (!page || page.failed || page.depth !== s.depth || !page.canBack || !worthKeeping(page.url)) return;
        if (!cur.follow || cur.shown?.id !== card.id) return;
        add(card, { url: page.url, title: page.title, moved: true }, true);
      }).catch((e: unknown) => console.error("could not keep the page", e));
    }, DWELL);
  };

  const onPage = (card: Opened) => (s: PageState) => {
    setAt({ url: s.url, title: s.title, moved: s.canBack || card.moved });
    followed(card, s);
    // A link card without a picture gets one the first time its page is opened.
    const n = latest.current.nodes.find((x) => x.id === card.id);
    if (n?.type !== "media" || n.data.src || n.data.fetch || card.moved || picturing.current.has(card.file)) return;
    // The card's own page: its address, or where the site sent it on the way in.
    if (s.canBack && !samePage(s.url, card.url)) return;
    picturing.current.add(card.file);
    setTimeout(() => pictureOrLog(card.file, s.url, s.title), 700);
  };

  /** The md of the shown page's card: what is taken from the panel is that card's, never another's. */
  const pageFile = (originId: string, page: ShownPage) => {
    const card = cardOfPage(latest.current.nodes, originId, page.url, page.moved);
    if (!card) throw new Error("Add this page to the board first.");
    return card.data.file;
  };

  /** `quiet`: by itself, while the user reads on: the keys stay in the page, and only a new card is told of. */
  const add = (from: Opened, page: ShownPage, quiet = false) => {
    const notice = (text: string) => void (quiet || now.current.notice(text));
    // Whatever it finds, the keys go back to the board: ⌘Z takes an addition back.
    if (!quiet) focusSoon(canvasEl.current);
    const { nodes: ns, edges: es } = latest.current;
    // Still the opened card's own page (a redirect may have changed its address): nothing to add.
    if (!page.moved && cardOfPage(ns, from.id, page.url, page.moved)?.id === from.id) return notice("This page is already on the board.");
    const taken = new Set([...ns.flatMap((n) => (n.type === "media" ? [n.data.file] : [])), ...now.current.loose()]);
    const r = addPage(ns, es, parent(from), page.url, page.title, taken);
    if (r.id === null) return notice("The card this page was opened from is gone.");
    if (trail.current.from === from.id) {
      trail.current.at = r.id;
      trail.current.seen.push({ url: page.url, id: r.id });
    }
    if (r.nodes === ns && r.edges === es) return notice("This page is already on the board.");
    const byPanel = r.added !== null && !shotOf(page.url);
    if (byPanel) picturedByPanel(board, r.added!);
    setNodes(r.nodes);
    setEdges(r.edges);
    if (quiet && r.added) now.current.notice("Added to the board.");
    notice(r.added ? "Added to the board." : "An arrow to the card already on the board.");
    // The card it points at is brought into view; a picture may still make it a little taller or shorter.
    const there = nodeRect(r.nodes, r.id);
    clearOfPanel({ ...there, h: Math.max(there.h, 270) });
    // One picture at a time, of the page the panel still shows.
    if (byPanel) pictureOrLog(r.added!, page.url, page.title);
  };

  const actions = (from: Opened): PanelActions => ({
    ...(saveMedia && {
      saveMedia(page: ShownPage) {
        const card = cardOfPage(latest.current.nodes, from.id, page.url, page.moved);
        saveMedia({ url: page.url, origin: card?.id ?? from.id, title: page.title, picture: card?.data.src ?? "" });
      },
    }),
    add: (page) => add(from, page),
    async newPicture(page) {
      await picture(pageFile(from.id, page), page.url, page.title);
      notice("New picture.");
    },
    async savePdf(page) {
      const file = pageFile(from.id, page);
      const name = await webHost()!.pdf(board, file.replace(/\.md$/, ""), page.url);
      notice(`Saved ${name}`);
    },
    async saveText(page) {
      const file = pageFile(from.id, page);
      const host = webHost()!;
      const got = await host.html();
      if (!samePage(got.url, page.url)) throw new Error("The page changed. Try again on the page you want.");
      const name = await host.saveText(board, file.replace(/\.md$/, ""), pageMarkdown(got));
      // At once: the panel turns to the text before the folder's change comes round.
      applyCards(onCard(file, (d) => ({ ...d, saved: { ...d.saved, md: name } })));
      notice(`Saved ${name}`);
    },
    openInBrowser,
    notice,
    follow,
    setFollow,
  });

  /** For a card's saved PDF and text (SavedContext). */
  const saved = useMemo(() => ({
    openPdf: (name: string) => void webHost()?.openPdf(board, name).catch((e: unknown) => now.current.notice(String(e))),
    showText: (id: string) => now.current.open(id, "text"),
  }), [board]);

  return { shown, width, text, open, close: () => setOpened(null), actions, onPage, saved };
}
