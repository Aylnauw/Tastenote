// The web panel (M12, look A): two rows of buttons over the live page. The page itself is a native view
// laid over `.wp-view`; it is always on top, so whenever something of the app's belongs there it is
// hidden, with a still of it in its place while a menu or dialog is open.

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { EditorState } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { ConfirmDialog } from "../board/ConfirmDialog";
import { Icon } from "../board/icons";
import { PopMenu } from "../board/PopMenu";
import { pageExtensions } from "../wiki/editor";
import { escapesIn } from "./escapes";
import "../wiki/wiki.css";
import { type PageState, type Rect, type WebHost } from "./host";
import "./web.css";

/** Menus, dialogs and search: what must never be under the page. */
const OVER = '[role="dialog"], [role="alertdialog"], [role="menu"], .shape-pick, .dialog-scrim, .search-scrim, .mcp-pop, .ly-menu, .hist';

/** The page shown; `moved`: something was clicked since the panel opened. */
export type ShownPage = { url: string; title: string; moved: boolean };

export type PanelActions = {
  /** Makes a card of the page shown, with an arrow from the card the browsing started at. */
  add(page: ShownPage): void;
  /** The shown page's card takes its picture from what the panel shows. */
  newPicture(page: ShownPage): Promise<void>;
  /** Saves the page shown; resolves once the file is there, or throws with why not. */
  savePdf(page: ShownPage): Promise<void>;
  saveText(page: ShownPage): Promise<void>;
  openInBrowser(url: string): void;
  /** Opens the Save media window for the page shown. Absent where nothing can be downloaded. */
  saveMedia?(page: ShownPage): void;
  notice(text: string): void;
  /** Whether a page opened from a link here becomes a card by itself. */
  follow: boolean;
  setFollow(on: boolean): void;
};

type Props = {
  host: WebHost;
  url: string;
  /** `url` is not the card's own page but one it was browsed on to. */
  moved: boolean;
  width: number;
  /** The saved text of the card's page; null when none has been saved. */
  text: string | null;
  /** The tab to open on, and how often it has been asked for. */
  tab?: "page" | "text";
  asked?: number;
  actions: PanelActions;
  /** The page shown, each time it changes and has finished loading. */
  onPage?(page: PageState): void;
  onClose(): void;
  /** Opens the window that copies logins from Chrome. Absent where there is no Chrome to read. */
  onLogins?(): void;
};

export function WebPanel({ host, url, moved, width, text, tab: first = "page", asked = 0, actions, onPage, onClose, onLogins }: Props) {
  const view = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PageState | null>(null);
  const [tab, setTab] = useState(first);
  // The card's Text mark on the panel already open.
  useEffect(() => setTab(first), [first, asked]);
  const [covered, setCovered] = useState(false);
  const [still, setStill] = useState<string | null>(null);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const [clearing, setClearing] = useState(false);
  const [saving, setSaving] = useState<"pdf" | "text" | null>(null);
  const failed = page?.failed && !page.loading ? page.failed : null;
  const hidden = tab === "text" || !!failed;
  const opened = useRef(false);
  const latest = useRef({ actions, onPage });
  latest.current = { actions, onPage };

  const rect = useCallback((): Rect => {
    const r = view.current!.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, []);

  useEffect(() => {
    opened.current = true;
    void host.open(url, rect()).catch((e: unknown) => latest.current.actions.notice(String(e)));
    const stop = host.notices((t) => latest.current.actions.notice(t));
    return () => {
      opened.current = false;
      stop();
      void host.close();
    };
    // One view per panel: another card or address is another panel (Board keys it by both).
  }, [host]);

  // What the page says about itself; asked for, since a page can change without loading.
  useEffect(() => {
    let last = "";
    let live = true;
    const read = async () => {
      const s = await host.state().catch(() => null);
      if (!live || !s) return;
      const key = JSON.stringify(s);
      if (key === last) return;
      last = key;
      setPage(s);
      if (!s.loading && !s.failed) latest.current.onPage?.(s);
    };
    const t = setInterval(() => void read(), 300);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [host]);

  // Anything of the app's over the page's place?
  useEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      const v = view.current?.getBoundingClientRect();
      if (!v) return;
      setCovered([...document.querySelectorAll(OVER)].some((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom;
      }));
    };
    const later = () => void (frame ||= requestAnimationFrame(look));
    const seen = new MutationObserver(later);
    seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "role"] });
    window.addEventListener("resize", later);
    later();
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", later);
      cancelAnimationFrame(frame);
    };
  }, []);

  // The page is on screen exactly when nothing else belongs in its place.
  useEffect(() => {
    let live = true;
    const show = async () => {
      if (hidden) return host.place(null);
      if (!covered) {
        await host.place(rect());
        if (live) setStill(null);
        return;
      }
      const shot = await host.still().catch(() => null);
      if (!live) return void (shot && URL.revokeObjectURL(shot));
      setStill(shot);
      await host.place(null);
    };
    void show().catch((e: unknown) => console.error("could not place the page", e));
    const moved = new ResizeObserver(() => void (!hidden && !covered && host.place(rect()).catch(() => {})));
    moved.observe(view.current!);
    // A wider or narrower window moves the frame without resizing it.
    const resized = () => void (!hidden && !covered && requestAnimationFrame(() => view.current && void host.place(rect()).catch(() => {})));
    window.addEventListener("resize", resized);
    return () => {
      live = false;
      moved.disconnect();
      window.removeEventListener("resize", resized);
    };
  }, [host, hidden, covered, width, rect]);
  useEffect(() => () => void (still && URL.revokeObjectURL(still)), [still]);

  const shown = page?.url || url;
  let parts: [string, string] = [shown, ""];
  try {
    const u = new URL(shown);
    parts = [u.host.replace(/^www\./, ""), decodeURI(`${u.pathname}${u.search}${u.hash}`).replace(/^\/$/, "")];
  } catch {
    /* shown as it is */
  }
  const title = page?.title || "";
  const ready = !!page && !page.failed && !!page.url;
  const now: ShownPage = { url: shown, title, moved: moved || !!page?.canBack };
  const save = (what: "pdf" | "text") => {
    if (saving) return;
    setSaving(what);
    void (what === "pdf" ? actions.savePdf(now) : actions.saveText(now))
      .then(() => { if (what === "text") setTab("text"); })
      .catch((e: unknown) => actions.notice(e instanceof Error ? e.message : String(e).replace(/^Error: /, "")))
      .finally(() => setSaving(null));
  };

  return (
    // WebKit gives a clicked button no focus: the panel takes it, so no key after a click here reaches the board.
    <section className="wp" aria-label="Web page" style={{ width }} tabIndex={-1} onPointerUp={(e) => { if (!e.currentTarget.contains(document.activeElement)) e.currentTarget.focus({ preventScroll: true }); }}>
      <div className="wp-bar">
        <button type="button" className="wp-b" aria-label="Back" title="Back" disabled={!page?.canBack} onClick={() => void host.go("back")}><Icon name="back" /></button>
        <button type="button" className="wp-b" aria-label="Forward" title="Forward" disabled={!page?.canForward} onClick={() => void host.go("forward")}><Icon name="fwd" /></button>
        <button type="button" className="wp-b" aria-label="Reload" title="Reload" onClick={() => void host.go("reload")}><Icon name="reload" /></button>
        <div className="wp-addr" data-loading={page?.loading ? "" : undefined} aria-label={`Address: ${shown}`}>
          {shown.startsWith("https:") && <Icon name="lock" />}
          <span><b>{parts[0]}</b>{parts[1]}</span>
        </div>
        <button type="button" className="wp-b" aria-label="Open in browser" title="Open in browser" onClick={() => actions.openInBrowser(shown)}><Icon name="out" /></button>
        <button type="button" className="wp-b" aria-label="Close" title="Close" onClick={onClose}><Icon name="close" /></button>
      </div>
      <div className="wp-bar wp-second">
        <div className="wp-seg" role="group" aria-label="Show">
          <button type="button" aria-pressed={tab === "page"} onClick={() => setTab("page")}>Page</button>
          <button type="button" aria-pressed={tab === "text"} onClick={() => setTab("text")}>Saved text</button>
        </div>
        <span className="wp-gap" />
        {actions.saveMedia && <button type="button" className="wp-b" aria-label="Save media" title="Save media" disabled={!ready} onClick={() => actions.saveMedia!(now)}><Icon name="down" /></button>}
        <button type="button" className="wp-b" aria-label="New picture" title="New picture" disabled={!ready || tab !== "page"} onClick={() => void actions.newPicture(now).catch((e: unknown) => actions.notice(String(e)))}><Icon name="camera" /></button>
        <button type="button" className="wp-b wp-t" disabled={!ready || !!saving} onClick={() => save("pdf")}>{saving === "pdf" ? "Saving…" : "Save PDF"}</button>
        <button type="button" className="wp-b wp-t" disabled={!ready || !!saving} onClick={() => save("text")}>{saving === "text" ? "Saving…" : "Save text"}</button>
        <button type="button" className="wp-b wp-go" disabled={!ready} onClick={() => actions.add(now)}>Add to board</button>
        <button type="button" className="wp-b" aria-label="More" title="More" aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}><Icon name="more" /></button>
      </div>
      <div className="wp-view" ref={view}>
        {tab === "text" ? <SavedText text={text} onUrl={actions.openInBrowser} />
          : failed ? (
            <div className="wp-none" role="status">
              <b>Couldn't load this page</b>
              <p>{failed}</p>
              <p className="wp-where">{parts.join("").split(/(?<=[/?&])/).map((piece, i) => <Fragment key={i}>{piece}<wbr /></Fragment>)}</p>
              <div>
                <button type="button" className="wp-b wp-t" onClick={() => void host.load(shown)}>Try again</button>
                <button type="button" className="wp-b wp-t" onClick={() => actions.openInBrowser(shown)}>Open in browser</button>
              </div>
            </div>
          ) : still && <img className="wp-still" src={still} alt="" />}
      </div>
      {menu && <PopMenu anchor={menu} align="right" label="Page actions" onClose={() => setMenu(null)} items={[{ label: "Add pages I open", checked: actions.follow, onSelect: () => actions.setFollow(!actions.follow) }, "sep", ...(onLogins ? [{ label: "Import logins from Chrome…", onSelect: onLogins }] : []), { label: "Clear browsing data…", danger: true, onSelect: () => setClearing(true) }]} />}
      {clearing && (
        <ConfirmDialog
          title="Clear browsing data?"
          body="You are signed out of every site in Tastenote, here and on the boards, and the data sites stored here is removed. Safari and Chrome are not touched."
          confirmLabel="Clear"
          onCancel={() => setClearing(false)}
          onConfirm={async () => {
            try {
              await host.clear();
              setClearing(false);
              return null;
            } catch (e) {
              console.error("could not clear the browsing data", e);
              return "Couldn't clear it.";
            }
          }}
        />
      )}
    </section>
  );
}

/** The saved markdown as the wiki's pages are shown, read only. */
function SavedText({ text, onUrl }: { text: string | null; onUrl(url: string): void }) {
  const el = useRef<HTMLDivElement>(null);
  const open = useRef(onUrl);
  open.current = onUrl;
  useEffect(() => {
    if (!el.current || text === null) return;
    const v = new EditorView({
      parent: el.current,
      state: EditorState.create({
        doc: text,
        extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.decorations.of(Decoration.set(escapesIn(text).map((at) => Decoration.replace({}).range(at, at + 1)))), pageExtensions({ wiki: () => {}, url: (u) => open.current(u) }, { has: () => true, readOnly: true, noChip: true })],
      }),
    });
    return () => v.destroy();
  }, [text]);
  if (text === null) return <div className="wp-none"><p>No text has been saved of this page.</p></div>;
  return <div className="pv wp-read" ref={el} />;
}
