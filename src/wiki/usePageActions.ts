import { type MutableRefObject, useCallback } from "react";
import { pageName } from "../store/wiki";
import { type PageChange, pageChangeTitle } from "../store/wikiChanges";
import { linkFrom, undoPage } from "./actions";
import { usePageChanges } from "./usePageChanges";
import type { NotesUi } from "./useWiki";

/** What Claude did to the open page (marks on its lines, a line at the foot when it happens, Undo), and links put on other pages to it. */
export function usePageActions(notes: NotesUi, pageRef: MutableRefObject<string | null>) {
  const { wiki, page, setSay, whileFrozen, closePage, commit } = notes;
  const { fs, index, reload } = wiki;

  const undoClaude = useCallback(async (c: PageChange) => {
    setSay(null);
    try {
      await whileFrozen(async () => {
        const did = await undoPage(fs, c);
        if (did !== "nothing") await commit(`Undo: ${pageChangeTitle(c)}`);
        // A page that went leads back to the board, not to an empty page.
        if (did === "gone") await closePage();
        await reload();
        if (did === "kept") setSay({ text: "What you changed since stays" });
      });
    } catch (e) {
      console.error("could not undo Claude's change", e);
      setSay({ text: "Couldn't undo Claude's change" });
    }
  }, [setSay, whileFrozen, fs, reload, closePage, commit]);
  const changes = usePageChanges(wiki, page, (c) => setSay({ text: pageChangeTitle(c), undo: () => void undoClaude(c) }));

  /** Makes the page `from`, which names the open page in plain words, link to it. */
  const linkHere = useCallback(async (from: string) => {
    const to = index?.pages.get(pageRef.current ?? "");
    if (!to) return;
    const there = pageName(from);
    try {
      const back = await linkFrom(fs, from, to);
      await reload();
      if (!back) return setSay({ text: `${there} changed and no longer names this page` });
      const undo = () => void back().then(() => reload()).then(() => setSay(null), () => setSay({ text: "Couldn't take the link back" }));
      setSay({ text: `Linked from ${there}`, undo });
    } catch (e) {
      console.error("could not link the page", e);
      setSay({ text: `Couldn't change ${there}` });
    }
  }, [index, fs, reload, setSay, pageRef]);

  return { changes, undoClaude, linkHere };
}
