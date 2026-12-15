import { useCallback, useMemo, useRef } from "react";
import { addLink, addToIdea, cutFromIdea, cutLink, endText, leadsTo, type Place, places, plain, plan, type Thing } from "../store/connect";
import { changeIdea, ideasIn, ideasPath } from "../store/ideas";
import { merge3 } from "../store/textMerge";
import { openPageName, type Wiki } from "../store/wiki";
import { editPage } from "./actions";
import type { Ideas } from "./useIdeas";
import type { NotesUi } from "./useWiki";

/** What a thing is called on screen. */
export const thingName = (t: Thing): string =>
  t.kind === "page" ? openPageName(t.path) : t.kind === "board" ? t.board : t.kind === "card" ? t.file.replace(/\.md$/, "") : short(plain(t.idea.text));
const short = (s: string) => ([...s].length > 48 ? `${[...s].slice(0, 46).join("")}…` : s);

export type Connect = {
  /** Writes a link between the two, with an Undo. False when it could not be (and it says why). `quiet`: says nothing when it worked. */
  join(a: Thing, b: Thing, quiet?: boolean): Promise<boolean>;
  /** Takes every link between the two out of the texts that hold one, with an Undo. */
  part(a: Thing, b: Thing): Promise<boolean>;
  /** Joins two things that hold no text to one that does, or that leads to both. */
  through(via: Thing, a: Thing, b: Thing): Promise<boolean>;
  /** A new idea that leads to all of `about`. */
  idea(words: string, about: Thing[]): Promise<boolean>;
  /** What an idea of an earlier list is now; null once it was removed. */
  ideaNow: Ideas["now"];
  /** Asks for a new page, joined to `to` once it is made. */
  page(name: string, to: Thing[]): void;
};

type Edit = { path: string; before: string; after: string };
/** An edit, and what takes it back when the line has changed since. */
type Done = Edit & { on: Thing; back: (text: string) => string };

/** Joining and parting pages, boards, cards and ideas; null while no wiki is open. */
export function useConnect(notes: NotesUi, ideas: Ideas | null): Connect | null {
  const at = useRef({ notes, ideas });
  at.current = { notes, ideas };
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const run = useCallback((f: (wiki: Wiki) => Promise<boolean>, failed: string): Promise<boolean> => {
    const done = queue.current.then(async () => {
      const index = at.current.notes.wiki.index;
      if (!index) return false;
      try {
        await at.current.notes.saveRef.current?.();
        return await f(index);
      } catch (e) {
        console.error(failed, e);
        at.current.notes.setSay({ text: failed });
        return false;
      }
    });
    queue.current = done;
    return done;
  }, []);

  const open = notes.wiki.index !== null && ideas !== null;
  return useMemo(() => {
    if (!open) return null;
    const { fs } = at.current.notes.wiki;
    const say = (text: string, edits: Done[]) =>
      at.current.notes.setSay({
        text,
        undo: () => {
          at.current.notes.setSay(null);
          void run(async () => {
            for (const { path, before, after, on, back } of [...edits].reverse()) {
              let clash = false;
              await editPage(fs, path, (t) => {
                clash = false;
                if (t === after) return before;
                const m = merge3(after, t, before);
                clash = m.conflicts.length > 0;
                // The same line was changed since: what it became stays, and only the link is taken back.
                return !clash ? m.text : on.kind === "page" ? back(t) : t;
              });
              if (clash && on.kind === "idea" && !(await at.current.ideas!.rewrite(on.idea, back))) at.current.notes.setSay({ text: "That idea has changed since, so it stays as it is" });
            }
            await at.current.notes.wiki.reload();
            return true;
          }, "Couldn't undo it");
        },
      });
    const rewrite = async (on: Thing, page: (t: string) => string, idea: (t: string) => string): Promise<Edit | null> => {
      if (on.kind === "idea") return at.current.ideas!.rewrite(on.idea, idea);
      if (on.kind !== "page") return null;
      return { path: on.path, ...(await editPage(fs, on.path, page)) };
    };
    const through = (via: Thing, a: Thing, b: Thing) =>
      run(async (wiki) => {
        const edits: Done[] = [];
        for (const to of [a, b]) {
          const p = plan(via, to, wiki);
          const did = "no" in p ? null : await rewrite(p.on, (t) => addLink(t, p.end), (t) => addToIdea(t, p.end));
          if ("no" in p || !did || (p.on.kind === "page" && !leadsTo(did.after, p.end))) {
            await at.current.notes.wiki.reload();
            const why = "no" in p ? p.no : "That could not be joined. Try again.";
            if (edits.length > 0) say(why, edits);
            else at.current.notes.setSay({ text: why });
            return false;
          }
          if (did.before !== did.after) edits.push({ ...did, on: p.on, back: (t) => (p.on.kind === "idea" ? cutFromIdea : cutLink)(t, p.end) });
        }
        await at.current.notes.wiki.reload();
        say(`Connected ${thingName(a)} and ${thingName(b)} through ${thingName(via)}`, edits);
        return true;
      }, "Couldn't connect them");
    const join = (a: Thing, b: Thing, quiet = false) =>
      run(async (wiki) => {
        const p = plan(a, b, wiki);
        if ("no" in p) {
          at.current.notes.setSay({ text: p.no });
          return false;
        }
        const did = await rewrite(p.on, (t) => addLink(t, p.end), (t) => addToIdea(t, p.end));
        if (!did) {
          at.current.notes.setSay({ text: "That idea has just changed. Try again." });
          return false;
        }
        await at.current.notes.wiki.reload();
        if (p.on.kind === "page" && !leadsTo(did.after, p.end)) at.current.notes.setSay({ text: `${thingName(p.on)} ends inside a code block, so a link can't be added` });
        else if (did.before === did.after) at.current.notes.setSay({ text: "They are connected already" });
        else if (!quiet) say(`Connected ${thingName(a)} and ${thingName(b)}`, [{ ...did, on: p.on, back: (t) => (p.on.kind === "idea" ? cutFromIdea : cutLink)(t, p.end) }]);
        return true;
      }, "Couldn't connect them");
    return {
      join,
      through,
      ideaNow: (idea) => at.current.ideas!.now(idea),
      part: (a, b) =>
        run(async (wiki) => {
          const there: Place[] = places(wiki, a, b).filter((p) => !p.fixed);
          const edits: Done[] = [];
          for (const p of there) {
            const did = await rewrite(p.on, (t) => cutLink(t, p.end), (t) => cutFromIdea(t, p.end));
            if (did && did.before !== did.after) edits.push({ ...did, on: p.on, back: (t) => (p.on.kind === "idea" ? addToIdea : addLink)(t, p.end) });
          }
          await at.current.notes.wiki.reload();
          if (edits.length === 0) at.current.notes.setSay({ text: "That link is no longer there" });
          else say(`Removed the link between ${thingName(a)} and ${thingName(b)}`, edits);
          return edits.length > 0;
        }, "Couldn't remove the link"),
      idea: async (words, about) => {
        let text = words;
        for (const to of about) {
          const p = plan({ kind: "idea", idea: { line: "", nth: 0, text: words } }, to, at.current.notes.wiki.index);
          if ("no" in p) {
            at.current.notes.setSay({ text: p.no });
            return false;
          }
          text = `${text} ${endText(p.end)}`;
        }
        const ok = await at.current.ideas!.add(text);
        if (ok)
          at.current.notes.setSay({
            text: "Idea added",
            undo: () => {
              at.current.notes.setSay(null);
              void run(async (wiki) => {
                const path = ideasPath(wiki);
                const made = (t: string) => ideasIn(t).find((i) => i.text === text && !i.done);
                if (path) await editPage(fs, path, (t) => (made(t) ? changeIdea(t, made(t)!, null) : t));
                await at.current.notes.wiki.reload();
                return true;
              }, "Couldn't take the idea back");
            },
          });
        return ok;
      },
      page: (name, to) => at.current.notes.ask({ what: "new", name, beside: true, then: async (path) => {
        for (const t of to) await join(t, { kind: "page", path }, true);
      } }),
    };
  }, [open, run]);
}
