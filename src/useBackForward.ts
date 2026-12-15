import { useCallback, useEffect, useRef, useState } from "react";

/** A place to go back to: a board, or a page of the wiki. */
export type View = { board: string } | { page: string };
const sameView = (a: View | undefined, b: View) => !!a && ("page" in a ? "page" in b && a.page === b.page : "board" in b && a.board === b.board);

type Opts = {
  /** What is open now, a new object each time something was opened; null while nothing is yet. */
  here: View | null;
  /** Boards renamed or deleted since, and pages that are gone, are skipped. */
  exists(view: View): boolean;
  /** Puts what was typed on disk first; false when the open page has to stay. */
  leave(): Promise<boolean>;
  /** Opens a place; false when that failed. */
  open(view: View): Promise<boolean>;
};

/** Boards and pages opened in this session, for Back and Forward. */
export function useBackForward({ here, exists, leave, open }: Opts) {
  // `i` is the open one.
  const [nav, setNav] = useState<{ list: View[]; i: number }>({ list: [], i: -1 });
  // Set by Back/Forward: the entry being opened, so it is not pushed as a new one.
  const stepping = useRef<number | null>(null);
  useEffect(() => {
    if (here === null) return;
    const k = stepping.current;
    stepping.current = null;
    setNav((n) => {
      if (sameView(n.list[n.i], here)) return n;
      if (k !== null && sameView(n.list[k], here)) return { ...n, i: k };
      return { list: [...n.list.slice(0, n.i + 1), here], i: n.i + 1 };
    });
  }, [here]);
  const step = async (dir: -1 | 1) => {
    for (let j = nav.i + dir; j >= 0 && j < nav.list.length; j += dir) {
      if (!exists(nav.list[j])) continue;
      if (!(await leave())) return;
      stepping.current = j;
      if (!(await open(nav.list[j]))) stepping.current = null;
      return;
    }
  };
  /** A page that was renamed or moved keeps its places in the list. */
  const movePage = useCallback((from: string, to: string) => {
    setNav((n) => ({ ...n, list: n.list.map((v) => ("page" in v && v.page === from ? { page: to } : v)) }));
  }, []);
  return {
    canBack: nav.list.slice(0, Math.max(0, nav.i)).some(exists),
    canForward: nav.list.slice(nav.i + 1).some(exists),
    back: () => void step(-1),
    forward: () => void step(1),
    movePage,
  };
}
