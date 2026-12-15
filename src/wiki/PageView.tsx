import { type MutableRefObject, useEffect, useRef, useState } from "react";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyField, historyKeymap } from "@codemirror/commands";
import { EditorState, type Extension, Transaction } from "@codemirror/state";
import { EditorView, keymap, tooltips } from "@codemirror/view";
import { Icon } from "../board/icons";
import { lineChanges } from "../store/textMerge";
import { createSaver } from "../store/useAutosave";
import { ownChange } from "./actions";
import { openPageName, type Wiki } from "../store/wiki";
import type { PageChange } from "../store/wikiChanges";
import { cardCompletions, linkCompletions, suggestWhileComposing } from "./complete";
import { type Follow, pageExtensions, setChanges, setShown, type Shown } from "./editor";
import { headingAt, headingsIn } from "../store/mentions";
import { openFind } from "./find";
import { jumpable, type Spot } from "./jump";
import { placeOn } from "./place";
import type { RefLooks } from "./refs";
import { typing } from "./typing";
import { moved, type Placed, placed, theirsIn } from "./conflicts";
import { createPageSync, type Lost, type Memory, type PageSync, plain } from "./pageSync";
import type { WikiData } from "./useWiki";
import "./wiki.css";

type Props = {
  wiki: WikiData;
  path: string;
  follow: Follow;
  /** The room the open panels take, so the page sits between them. */
  left: number;
  right: number;
  /** Where cards of boards are looked up. */
  cards: RefLooks | null;
  /** Beside the board instead of over it: how wide, and the bar on top. */
  dock?: { width: number; head: React.ReactNode; /** Cards are held over it. */ drop: boolean } | null;
  /** Set to this page's flush: what was typed is on disk once it resolves. */
  saveRef: MutableRefObject<(() => Promise<void>) | null>;
  onFailed: (failed: boolean) => void;
  /** Set when a line turned out to be changed on both sides. */
  conflictRef: MutableRefObject<boolean>;
  frozen: boolean;
  /** Offers a page that a link names and nobody made. */
  onCreate: (name: string) => void;
  /** Claude's changes to this page that carry marks. */
  changes: PageChange[];
  /** An older version to show in the page's place, read only. */
  old: { text: string; when: string } | null;
  onBack: () => void;
  /** Set to what puts a text in the page as an edit of the user's: saved, and taken back by ⌘Z. */
  restoreRef: MutableRefObject<((text: string) => void) | null>;
  /** A line at the foot of the page, shown while there is no conflict to show. */
  children?: React.ReactNode;
};

const shownFor = (index: Wiki, path: string, cards: RefLooks | null): Shown => ({
  cards,
  has: (t) => index.resolve(t) !== null,
  readOnly: index.pages.get(path)?.access === "read",
  raw: path === "log.md",
  peek(target, part) {
    const page = index.pages.get(index.resolve(target) ?? "");
    if (!page || page.path === path) return null;
    const at = part ? headingAt(page.text, part) : null;
    return { name: openPageName(page.path), summary: at ? "" : page.summary, text: at ? page.text.slice(at.at) : page.text };
  },
});

/** Where each page was left while the app is open, and its undo steps, so ⌘Z still works after a visit elsewhere. */
const LEFT = new Map<string, { scroll: number; state: unknown; doc: string; conflicts: Placed[]; lost: Lost[] }>();
/** What the app knows of each page's file from earlier visits. */
const MEMORY = new Map<string, Memory>();
const FIELDS = { history: historyField };

/** Changes `view` to read `to`, touching only what differs; not a step of the user's own undo. */
function takeIn(view: EditorView, to: string) {
  const from = view.state.doc.toString();
  const changes = lineChanges(from, to).map((c) => {
    // Inside a changed line, only its changed middle: the cursor stays where it was.
    const old = from.slice(c.from, c.to);
    let a = 0;
    while (a < old.length && a < c.insert.length && old[a] === c.insert[a]) a++;
    let b = 0;
    while (b < old.length - a && b < c.insert.length - a && old[old.length - 1 - b] === c.insert[c.insert.length - 1 - b]) b++;
    return { from: c.from + a, to: c.to - b, insert: c.insert.slice(a, c.insert.length - b) };
  });
  if (changes.length > 0) view.dispatch({ changes, annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)] });
}

/** Shows a heading near the top of the page, the cursor at its end. */
function goTo(view: EditorView, spot: Spot) {
  const text = view.state.doc.toString();
  const at = spot.nth === undefined ? headingAt(text, spot.part) : headingsIn(text).filter((h) => h.text === spot.part)[spot.nth];
  if (!at) return;
  const end = view.state.doc.lineAt(at.at).to;
  view.dispatch({ selection: { anchor: end }, effects: EditorView.scrollIntoView(at.at, { y: "start", yMargin: 24 }) });
  view.focus();
}

/** A page's markdown, in the place of the board or beside it. */
export function PageView({ wiki, path, follow, left, right, cards, dock, saveRef, onFailed, conflictRef, frozen, onCreate, changes, old, onBack, restoreRef, children }: Props) {
  const changesNow = useRef(changes);
  changesNow.current = changes;
  useEffect(() => view.current?.dispatch({ effects: setChanges.of(changes) }), [changes]);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const check = useRef<(() => void) | null>(null);
  const latest = useRef({ follow, onFailed, onCreate, index: wiki.index, cards });
  latest.current = { follow, onFailed, onCreate, index: wiki.index, cards };
  const [problem, setProblem] = useState<string | null>(null);
  // Lines both sides changed, shown one after the other. The list lives in a ref, moved along with every edit.
  const conflicts = useRef<Placed[]>([]);
  const [conflictCount, setConflictCount] = useState(0);
  const setConflicts = (list: Placed[]) => {
    conflicts.current = list;
    setConflictCount(list.length);
  };
  // Words of the user's that another program's old copy took off the page.
  const [lost, setLost] = useState<Lost[]>([]);
  const lostNow = useRef(lost);
  lostNow.current = lost;
  const sync = useRef<PageSync | null>(null);
  const there = wiki.index?.pages.has(path) ?? false;
  // Once a page is open its editor stays, also when the file cannot be read for a while: there may be words in it that are nowhere else.
  const [held, setHeld] = useState<string | null>(null);
  const start = there || held === path;
  const { fs, index, skipped } = wiki;

  useEffect(() => {
    if (!start) return;
    let live = true;
    let stop = () => {};
    void fs.read(path).then(
      (text) => {
        if (!live || !host.current) return;
        if (text === null) return setProblem("This page is no longer in the wiki.");
        setProblem(null);
        stop = mount(text);
        setHeld(path);
      },
      (e: unknown) => live && setProblem(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
      stop();
    };

    function mount(text: string): () => void {
      const at = latest.current.index!;
      const readOnly = at.pages.get(path)?.access === "read";
      const name = openPageName(path);
      const memory = MEMORY.get(path) ?? {};
      MEMORY.set(path, memory);
      const was = LEFT.get(path);
      setLost(was?.lost ?? []);
      const page = createPageSync({
        memory,
        onLost: (l) => {
          // The user did it themselves, in the Ideas list or by a rename.
          if (ownChange(path, l.was, l.now)) return;
          // What Claude took out through Tastenote is in its record, with an Undo of its own.
          const tell = (recs: PageChange[]) => {
            if (recs.some((c) => c.after === l.now)) return;
            if (live) setLost((list) => [...list, l]);
            else LEFT.get(path)?.lost.push(l); // shown on the next visit
          };
          void fs.changes(path).then(tell, () => tell([]));
        },
        path,
        base: text,
        fs,
        get: () => v.state.doc.toString(),
        apply: (t) => takeIn(v, t),
        busy: () => v.composing,
        onConflict: (c) => {
          conflictRef.current = true;
          setConflicts([...conflicts.current, ...placed(c, v.state.doc.length)]);
        },
      });
      sync.current = page;
      const saver = createSaver(() => page.save(), 500, { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) }, (failed) => latest.current.onFailed(failed));
      const extensions: Extension[] = [
        pageExtensions({ wiki: (t, p) => latest.current.follow.wiki(t, p), url: (u) => latest.current.follow.url(u) }, shownFor(at, path, latest.current.cards)),
        EditorState.readOnly.of(readOnly),
        // Lists and looks stay on the page: past its edges the panels would cover them.
        tooltips({
          tooltipSpace: (view) => {
            const r = view.scrollDOM.getBoundingClientRect();
            return { left: r.left + 12, right: r.right - 12, top: r.top, bottom: r.bottom - 12 };
          },
        }),
        EditorView.contentAttributes.of({ "aria-label": readOnly ? `${name}, read only` : name, "aria-multiline": "true", spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
        ...(readOnly
          ? []
          : [
              history(),
              autocompletion({ override: [linkCompletions(() => latest.current.index, path, (n) => latest.current.onCreate(n)), cardCompletions(() => latest.current.cards)], icons: false, activateOnTyping: true, optionClass: (c) => `cm-opt-${c.type}` }),
              suggestWhileComposing(),
              keymap.of(completionKeymap),
              typing(),
              // ⌘/ is the list of shortcuts; the editor's own would write a comment into the page.
              keymap.of([...historyKeymap, ...defaultKeymap.filter((k) => k.key !== "Mod-/")]),
              EditorView.updateListener.of((u) => {
                if (u.docChanged) conflicts.current = conflicts.current.map((c) => moved(c, u.changes));
                if (u.docChanged && u.transactions.some((t) => t.docChanged && !t.annotation(Transaction.remote))) saver.schedule();
              }),
              EditorView.domEventHandlers({
                // What waited for the syllable to end goes in now.
                compositionend: () => void setTimeout(() => check.current?.(), 0),
              }),
            ]),
      ];
      const doc = plain(text);
      let state: EditorState | null = null;
      if (was && !readOnly && (was.state as { doc?: string }).doc === doc) {
        try {
          state = EditorState.fromJSON(was.state, { extensions }, FIELDS);
        } catch {
          state = null;
        }
      }
      const v = new EditorView({ parent: host.current!, state: state ?? EditorState.create({ doc, extensions }) });
      view.current = v;
      // The page before this one had the keys; left to the window they would reach the board.
      if (document.activeElement === host.current) v.focus();
      v.dispatch({ effects: setChanges.of(changesNow.current) });
      v.scrollDOM.scrollTop = was?.scroll ?? 0;
      if (was && was.doc === doc) setConflicts(was.conflicts);
      const put = (pieces: string[]) => {
        for (const piece of pieces) {
          const at = placeOn(v.state.doc.toString(), v.state.selection.main.head, piece);
          v.dispatch({ changes: at, selection: { anchor: at.from + at.insert.length }, userEvent: "input.put", scrollIntoView: true });
        }
      };
      const jump = jumpable(path, (spot) => goTo(v, spot), readOnly ? null : put);
      // Once the lines are measured, or it lands short.
      if (jump.spot) requestAnimationFrame(() => v.dom.isConnected && goTo(v, jump.spot!));
      if (jump.pieces && !readOnly) put(jump.pieces);
      let kept: string | null = null;
      const flush = async () => {
        try {
          await saver.flush();
          await page.save(true);
        } catch (e) {
          // Not in the page's file: at least in a file of its own, outside the wiki.
          const text = v.state.doc.toString();
          if (text !== kept) await fs.keep(path, text).then(() => (kept = text), (x: unknown) => console.error("could not keep a copy either", x));
          throw e;
        }
      };
      if (!readOnly) saveRef.current = flush;
      const restore = (to: string) => {
        const changes = lineChanges(v.state.doc.toString(), plain(to));
        if (changes.length > 0) v.dispatch({ changes, userEvent: "input.restore" });
        v.focus();
      };
      if (!readOnly) restoreRef.current = restore;
      check.current = () => {
        void page.check().then(
          () => page.pending() && saver.schedule(),
          (e: unknown) => console.error("could not read the page again", e),
        );
      };
      return () => {
        jump.leave();
        if (v.hasFocus) host.current?.focus({ preventScroll: true });
        LEFT.set(path, { scroll: v.scrollDOM.scrollTop, state: readOnly ? null : v.state.toJSON(FIELDS), doc: v.state.doc.toString(), conflicts: conflicts.current, lost: [...lostNow.current] });
        if (saveRef.current === flush) saveRef.current = null;
        if (restoreRef.current === restore) restoreRef.current = null;
        check.current = null;
        view.current = null;
        sync.current = null;
        setHeld(null);
        setConflicts([]);
        setLost([]);
        // The app has flushed already; this is for a page taken away in any other way.
        const last = page.pending() ? flush() : Promise.resolve();
        void last.catch((e: unknown) => console.error("could not save the page", e)).finally(() => v.destroy());
      };
    }
  }, [fs, path, start, saveRef, restoreRef, conflictRef]);

  // An older version stands over the page, which stays as it is underneath.
  const oldHost = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!old || !oldHost.current || !latest.current.index) return;
    const shown = { ...shownFor(latest.current.index, path, latest.current.cards), readOnly: true, noChip: true };
    const v = new EditorView({
      parent: oldHost.current,
      state: EditorState.create({
        doc: plain(old.text),
        extensions: [pageExtensions({ wiki: (t, p) => latest.current.follow.wiki(t, p), url: (u) => latest.current.follow.url(u) }, shown), EditorState.readOnly.of(true), EditorView.contentAttributes.of({ "aria-label": `${openPageName(path)}, ${old.when}, read only` })],
      }),
    });
    return () => v.destroy();
  }, [old, path]);

  // The wiki was read again: this page may have changed on disk, and links may have gained their page.
  useEffect(() => {
    if (!index) return;
    // A name that is free again may become another page.
    for (const p of MEMORY.keys()) if (p !== path && !index.pages.has(p) && !skipped.some(([s]) => s === p)) MEMORY.delete(p);
    if (!view.current) return;
    view.current.dispatch({ effects: setShown.of(shownFor(index, path, cards)) });
    check.current?.();
  }, [index, path, skipped, cards]);

  // ⌘F with nothing in hand finds in the page too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.code !== "KeyF" || e.defaultPrevented || !view.current) return;
      const at = e.target instanceof Element ? e.target : null;
      if (at !== document.body && !at?.closest(".pv")) return;
      e.preventDefault();
      openFind(view.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const conflict = conflictCount > 0 ? conflicts.current[0] : undefined;
  const settle = (theirs: boolean) => {
    const v = view.current;
    const c = conflicts.current[0];
    if (!v || !c) return;
    // Off the list first, or it would be moved along by its own edit.
    setConflicts(conflicts.current.slice(1));
    if (theirs) v.dispatch({ changes: theirsIn(c, v.state.doc), userEvent: "input" });
    v.focus();
  };
  const gone = lost[0];
  const answer = (putBack: boolean) => {
    const v = view.current;
    if (!v || !gone) return;
    setLost(lost.slice(1));
    if (putBack) {
      const changes = lineChanges(v.state.doc.toString(), gone.putBack(v.state.doc.toString()));
      if (changes.length > 0) v.dispatch({ changes, userEvent: "input.restore" });
    }
    v.focus();
  };
  // Away from the list, but open here: its words stay on screen while they are nowhere else, or while it only cannot be read.
  const why = wiki.skipped.find(([p]) => p === path)?.[1];
  const stranded = index !== null && !there && held === path && (why !== undefined || sync.current?.pending() === true);
  const note = !index ? (wiki.state?.problem ?? "Reading the wiki…") : !there && !stranded ? "This page is no longer in the wiki." : problem;

  return (
    <section className={["pv", path === "log.md" && "is-log", dock && "pvd", dock?.drop && "is-drop"].filter(Boolean).join(" ")} style={dock ? { right: 0, width: dock.width } : { left, right }} aria-label="Page">
      {dock?.head}
      {dock?.drop && <div className="pvd-drop" role="status">{index?.pages.get(path)?.access === "read" ? "Drop to pick a page" : "Drop to add to this page"}</div>}
      {note && <p className="pv-note" role="status">{note}</p>}
      {stranded && <p className="pv-stranded" role="alert">This page can't be read right now{why ? ` (${why.replace(/: .*$/, "")})` : ""}. What you typed is still here, and is saved once it can be.</p>}
      <div className="pv-host" ref={host} tabIndex={-1} hidden={note !== null} inert={old !== null || frozen} />
      {old && (
        <div className="pv-old">
          <div className="pv-host" ref={oldHost} />
          <div className="old-bar" role="status">
            <span>{old.when}, read-only</span>
            <button type="button" className="hist-btn" onClick={onBack}>Back to now</button>
          </div>
        </div>
      )}
      {conflict ? (
        <div className="pv-toast is-conflict" role="alert">
          <div>
            <b>This line also changed outside Tastenote. Yours is kept.{conflictCount > 1 ? ` (1 of ${conflictCount})` : ""}</b>
            <p>{conflict.theirs.trim() || "It was removed there."}</p>
          </div>
          <button type="button" onClick={() => settle(true)}>Use theirs</button>
          <button type="button" aria-label="Keep mine" title="Keep mine" onClick={() => settle(false)}>
            <Icon name="close" />
          </button>
        </div>
      ) : gone ? (
        <div className="pv-toast is-conflict" role="alert">
          <div>
            <b>Another program replaced this page with an older copy. Words you saved are gone from it.{lost.length > 1 ? ` (1 of ${lost.length})` : ""}</b>
            <p>{gone.lines.join("\n")}</p>
          </div>
          <button type="button" onClick={() => answer(true)}>Put back</button>
          <button type="button" aria-label="Leave the page as it is" title="Leave the page as it is" onClick={() => answer(false)}>
            <Icon name="close" />
          </button>
        </div>
      ) : (
        children
      )}
    </section>
  );
}
