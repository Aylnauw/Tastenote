import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Naming } from "./PageDialogs";
import { buildWiki, type Wiki } from "../store/wiki";
import { openWikiFs, type Pages, type WikiFs, type WikiState } from "../store/wikiFs";

export type WikiData = {
  fs: WikiFs;
  /** Null while the first look is under way. */
  state: WikiState | null;
  /** Null until the pages of an opened wiki are read. */
  index: Wiki | null;
  mtimes: Map<string, number>;
  /** Pages that could not be read, with why. */
  skipped: [string, string][];
  /** The one button. */
  open(): Promise<void>;
  /** Reads every page again. */
  reload(): Promise<void>;
};

export type LeftTab = "boards" | "pages" | "ideas";

/** What the board's frame needs to show pages: which one is open, and the left panel's tab. */
export type NotesUi = {
  wiki: WikiData;
  /** The open page's path; null while the board shows. */
  page: string | null;
  /** The page stands beside the board instead of over it. */
  beside: boolean;
  setBeside(beside: boolean): void;
  /** Opens a page beside the board. */
  openBeside(path: string): Promise<boolean>;
  /** Goes to the page the one beside the board was opened from; null when there is none. */
  backBeside: (() => void) | null;
  /** Both put what was typed on disk first, and stay where they are (false) when that fails. */
  openPage(path: string): Promise<boolean>;
  closePage(): Promise<boolean>;
  /** Set by the open page to its flush. */
  saveRef: MutableRefObject<(() => Promise<void>) | null>;
  /** Set by the open page when its flush found a line changed on both sides: the user sees that before leaving. */
  conflictRef: MutableRefObject<boolean>;
  /** The page's file is being moved or taken back: nothing can be typed until that is done. */
  frozen: boolean;
  whileFrozen(f: () => Promise<void>): Promise<void>;
  failed: boolean;
  setFailed(failed: boolean): void;
  /** Asks for a name: a new page, or the open one's. */
  ask(naming: Naming): void;
  /** A line at the foot of the page, with Undo when there is something to take back. */
  say: { text: string; undo?: () => void } | null;
  setSay(say: { text: string; undo?: () => void } | null): void;
  /** Puts what was written into the wiki's git history now, as `message`. Never rejects. */
  commit(message?: string): Promise<void>;
  tab: LeftTab;
  setTab(tab: LeftTab): void;
  toggled: ReadonlySet<string>;
  toggle(key: string): void;
};

const said = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error: /, "");

/** The opened wiki and its pages, read again whenever anything in it changes. */
export function useWiki(on: boolean, touched: () => void): WikiData {
  const [fs] = useState(() => {
    const disk = openWikiFs();
    return { ...disk, swap: async (...a: Parameters<WikiFs["swap"]>) => { const r = await disk.swap(...a); if (r.ok) touched(); return r; } } satisfies WikiFs;
  });
  const [state, setState] = useState<WikiState | null>(null);
  const [data, setData] = useState<{ index: Wiki; mtimes: Map<string, number>; skipped: Pages["skipped"] } | null>(null);
  // One read at a time; a change during one asks for another after it.
  const reading = useRef<Promise<void> | null>(null);
  const again = useRef(false);

  const reload = useCallback((): Promise<void> => {
    if (reading.current) {
      again.current = true;
      return reading.current;
    }
    const run = async () => {
      do {
        again.current = false;
        try {
          const { pages, skipped } = await fs.pages();
          setData({ index: buildWiki(pages), mtimes: new Map(pages.map((p) => [p.path, p.mtimeMs])), skipped });
          setState((s) => (s?.problem ? { ...s, problem: null } : s));
        } catch (e) {
          setState((s) => ({ root: s?.root ?? null, problem: said(e) }));
        }
      } while (again.current);
    };
    return (reading.current = run().finally(() => (reading.current = null)));
  }, [fs]);

  useEffect(() => {
    if (!on) return;
    fs.state().then(setState, (e: unknown) => setState({ root: null, problem: said(e) }));
  }, [fs, on]);

  const root = state?.root ?? null;
  useEffect(() => {
    if (!root) return;
    void reload();
    let wait: ReturnType<typeof setTimeout> | undefined;
    const stop = fs.watch(() => {
      clearTimeout(wait);
      wait = setTimeout(() => void reload(), 60);
    });
    return () => {
      clearTimeout(wait);
      stop();
    };
  }, [fs, root, reload]);

  const open = useCallback(async () => {
    try {
      const next = await fs.open();
      setState(next);
      if (next.root && !next.problem) await reload();
    } catch (e) {
      setState({ root: null, problem: said(e) });
    }
  }, [fs, reload]);

  return useMemo(
    () => ({ fs, state, index: data?.index ?? null, mtimes: data?.mtimes ?? new Map(), skipped: data?.skipped ?? [], open, reload }),
    [fs, state, data, open, reload],
  );
}
