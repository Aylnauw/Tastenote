import { useCallback, useEffect, useState } from "react";
import type { HistoryState } from "../board/useHistory";
import type { PageVersion } from "../store/wikiFs";
import type { NotesUi } from "./useWiki";

export type ShownVersion = PageVersion & { who: "claude" | "user" };
export type PageHistoryView = {
  open: boolean;
  setOpen(open: boolean | ((was: boolean) => boolean)): void;
  state: HistoryState;
  left: boolean;
  versions: ShownVersion[];
  /** An older version on screen, read only. */
  viewing: { version: ShownVersion; text: string } | null;
  show(v: ShownVersion): void;
  back(): void;
};

/** The open page's older versions, from the wiki's own git repository. */
export function usePageHistory(notes: NotesUi, page: string | null): PageHistoryView {
  const { wiki, saveRef, commit } = notes;
  const { fs, index } = wiki;
  const [open, setOpen] = useState(false);
  const [got, setGot] = useState<{ state: HistoryState; left: boolean; versions: ShownVersion[] }>({ state: "loading", left: false, versions: [] });
  const [viewing, setViewing] = useState<PageHistoryView["viewing"]>(null);
  useEffect(() => {
    setOpen(false);
    setViewing(null);
  }, [page]);
  useEffect(() => {
    if (!open || page === null) return;
    let live = true;
    void (async () => {
      try {
        // What was just typed is a version too.
        await saveRef.current?.();
        await commit();
        const h = await fs.history(page);
        if (live) setGot({ state: h.on ? "on" : "other", left: h.left, versions: h.versions.map((v) => ({ ...v, who: v.claude ? "claude" : "user" })) });
      } catch (e) {
        console.error("could not read the page's history", e);
        if (live) setGot({ state: "failed", left: false, versions: [] });
      }
    })();
    return () => {
      live = false;
    };
  }, [open, page, fs, index, saveRef, commit]);
  const show = useCallback((version: ShownVersion) => {
    void fs.version(version.path, version.id).then(
      (text) => setViewing({ version, text }),
      (e: unknown) => {
        console.error("could not read the version", e);
        setGot((g) => ({ ...g, state: "failed" }));
      },
    );
  }, [fs]);
  const back = useCallback(() => setViewing(null), []);
  return { open, setOpen, ...got, viewing, show, back };
}
