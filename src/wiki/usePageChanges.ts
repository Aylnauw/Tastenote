import { useEffect, useRef, useState } from "react";
import type { PageChange } from "../store/wikiChanges";
import type { WikiData } from "./useWiki";

/** How long Claude's lines keep their marks. Undo stays in the panel as long as the record does. */
const MARKED_MS = 7 * 24 * 60 * 60 * 1000;
const NONE: PageChange[] = [];

/** What Claude did to the open page, read again when the wiki changes. `onNew`: a change that came while the page was open. */
export function usePageChanges(wiki: WikiData, path: string | null, onNew: (c: PageChange) => void): { all: PageChange[]; marked: PageChange[] } {
  const [got, setGot] = useState<{ path: string | null; all: PageChange[]; marked: PageChange[] }>({ path: null, all: NONE, marked: NONE });
  const known = useRef<{ path: string | null; ids: Set<string> }>({ path: null, ids: new Set() });
  const tell = useRef(onNew);
  tell.current = onNew;
  const { fs, index } = wiki;
  useEffect(() => {
    if (path === null || !index) return;
    let live = true;
    void fs.changes(path).then(
      (all) => {
        if (!live) return;
        const same = known.current.path === path;
        const fresh = same ? all.find((c) => !known.current.ids.has(c.id)) : undefined;
        known.current = { path, ids: new Set(all.map((c) => c.id)) };
        setGot({ path, all, marked: all.filter((c) => Date.now() - Date.parse(c.at) < MARKED_MS) });
        if (fresh) tell.current(fresh);
      },
      (e: unknown) => console.error("could not read Claude's changes", e),
    );
    return () => {
      live = false;
    };
  }, [fs, index, path]);
  return got.path === path ? got : { all: NONE, marked: NONE };
}
