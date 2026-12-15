import { useCallback, useMemo, useRef } from "react";
import { addIdea, changeIdea, hasIdea, type Idea, ideaAfter, IDEAS_FOLDER, IDEAS_NAME, IDEAS_SUMMARY, ideasIn, ideasPath } from "../store/ideas";
import { newPage } from "../store/wikiEdit";
import { today } from "../ingest/rules";
import { editPage, registerPage, takeBack } from "./actions";
import type { NotesUi } from "./useWiki";

export type Ideas = {
  list: Idea[];
  /** The page they are on; null before the first. */
  path: string | null;
  /** False when it could not be written; the words are then still the caller's. */
  add(text: string): Promise<boolean>;
  change(idea: Idea, to: { done?: boolean; text?: string }): void;
  /** With an Undo at the foot of the window. */
  remove(idea: Idea): void;
  /** What an idea of an earlier list is now, after the changes made here; null once it was removed. */
  now(idea: Pick<Idea, "line" | "nth">): Pick<Idea, "line" | "nth"> | null;
  /** Rewrites an idea's text (its links) as it is on disk by then. Null when the idea is gone; rejects when it could not be written. */
  rewrite(idea: Pick<Idea, "line" | "nth">, f: (text: string) => string): Promise<{ path: string; before: string; after: string } | null>;
};

/** The ideas of the open wiki, and what can be done with them; null while no wiki is open. */
export function useIdeas(notes: NotesUi): Ideas | null {
  const { index, fs } = notes.wiki;
  const path = index ? ideasPath(index) : null;
  const text = path ? index!.pages.get(path)!.text : "";
  const list = useMemo(() => ideasIn(text), [text]);
  const at = useRef(notes);
  at.current = notes;
  // An idea as the list shows it, and as it reads since it was changed: the next change may come before the list is read again.
  const became = useRef(new Map<string, Pick<Idea, "line" | "nth">>());
  // The same by the idea itself, which also tells two with the same words apart; null: it was removed.
  const isNow = useRef(new WeakMap<object, Pick<Idea, "line" | "nth"> | null>());
  const seen = useRef<Idea[][]>([]);
  if (seen.current[0] !== list) seen.current = [list, ...seen.current].slice(0, 4);
  // One write after another, each on what the page is by then.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const run = useCallback((f: (n: NotesUi) => Promise<void>, failed: string): Promise<boolean> => {
    const done = queue.current.then(async () => {
      try {
        // The page may be open with something typed that is not on disk yet.
        await at.current.saveRef.current?.();
        await f(at.current);
        await at.current.wiki.reload();
        return true;
      } catch (e) {
        console.error(failed, e);
        at.current.setSay({ text: failed });
        return false;
      }
    });
    queue.current = done;
    return done;
  }, []);

  return useMemo(() => {
    if (!index) return null;
    const write = async (f: (t: string) => string) => {
      const now = at.current.wiki.index && ideasPath(at.current.wiki.index);
      if (!now) throw new Error("the page is gone");
      return { path: now, ...(await editPage(fs, now, f)) };
    };
    const change = async (idea: Pick<Idea, "line" | "nth">, to: Parameters<typeof changeIdea>[2] | ((text: string) => string)) => {
      let was = idea;
      let there = false;
      const did = await write((t) => {
        const known = isNow.current.get(idea);
        there = false;
        if (known === null) return t;
        was = known ?? idea;
        for (let i = 0; i < 20 && !hasIdea(t, was); i++) {
          const next = became.current.get(`${was.nth}\n${was.line}`);
          if (!next) break;
          was = next;
        }
        const it = ideasIn(t).find((i) => i.line === was.line && i.nth === was.nth);
        there = !!it;
        return changeIdea(t, was, typeof to === "function" ? { text: to(it?.text ?? "") } : to);
      });
      const now = to && did.before !== did.after ? ideaAfter(did.before, did.after, was) : null;
      if (now) became.current.set(`${was.nth}\n${was.line}`, now);
      if (there && did.before !== did.after) {
        for (const one of new Set<Pick<Idea, "line" | "nth">>([idea, ...seen.current.flat()])) {
          const key = isNow.current.has(one) ? isNow.current.get(one)! : { line: one.line, nth: one.nth };
          if (!key) continue;
          const same = key.line === was.line;
          if (to) isNow.current.set(one, ideaAfter(did.before, did.after, key) ?? key);
          else if (same && key.nth === was.nth) isNow.current.set(one, null);
          else if (same && key.nth > was.nth) isNow.current.set(one, { line: key.line, nth: key.nth - 1 });
        }
      }
      return { ...did, there };
    };
    return {
      list,
      path,
      now: (idea) => (isNow.current.has(idea) ? isNow.current.get(idea)! : idea),
      add: (idea) =>
        run(async (n) => {
          if (n.wiki.index && ideasPath(n.wiki.index)) return void (await write((t) => addIdea(t, idea, today())));
          const own = `wiki/${IDEAS_FOLDER}/${IDEAS_NAME}.md`;
          const first = addIdea(newPage(IDEAS_NAME, today(), { summary: IDEAS_SUMMARY }), idea, today());
          if (!(await fs.swap(own, null, first)).ok) return void (await editPage(fs, own, (t) => addIdea(t, idea, today())));
          // The idea is on its page by now; failing here would put it back in the field, to be added twice.
          await registerPage(fs, IDEAS_FOLDER, IDEAS_NAME, IDEAS_SUMMARY).catch((e: unknown) => {
            console.error("the Ideas page has no line in _index.md", e);
            n.setSay({ text: "The idea is saved, but the Ideas page is not in the index" });
          });
        }, "Couldn't save the idea"),
      change: (idea, to) => void run(async () => void (await change(idea, to)), "Couldn't change the idea"),
      remove: (idea) =>
        void run(async (n) => {
          const did = await change(idea, null);
          if (did.before === did.after) return;
          n.setSay({
            text: "Idea removed",
            undo: () => {
              at.current.setSay(null);
              void run(async () => void (await editPage(fs, did.path, takeBack(did))), "Couldn't bring the idea back");
            },
          });
        }, "Couldn't remove the idea"),
      rewrite: (idea, f) => {
        const done = queue.current.then(async () => {
          await at.current.saveRef.current?.();
          const { there, ...did } = await change(idea, f);
          await at.current.wiki.reload();
          return there ? did : null;
        });
        queue.current = done.catch(() => {});
        return done;
      },
    };
  }, [index, fs, list, path, run]);
}
