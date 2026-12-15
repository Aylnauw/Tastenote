import { useMemo, useState } from "react";
import { putArrows, withArrow, withoutArrow } from "../store/arrows";
import type { BoardFs } from "../store/fs";
import type { NotesUi } from "../wiki/useWiki";

export type Arrows = {
  /** Goes up with each change, for what shows arrows of boards that are not open. */
  n: number;
  draw(board: string, from: string, to: string): Promise<boolean>;
  cut(board: string, one: string, other: string): Promise<boolean>;
};

const name = (file: string) => file.replace(/\.md$/, "");

/** board.json changed by `f` as it is on disk by then; null from `f` gives up. */
async function change(fs: BoardFs, board: string, f: (text: string) => string | null): Promise<{ before: string; after: string } | null> {
  const rel = `${board}/board.json`;
  let text = await fs.readText(rel);
  for (let tries = 0; tries < 50; tries++) {
    const next = text === null ? null : f(text);
    if (text === null || next === null) return null;
    if (next === text) return { before: text, after: text };
    const s = await fs.swapText(rel, text, next);
    if (s.ok) return { before: text, after: next };
    text = s.current;
  }
  throw new Error(`${rel} keeps changing`);
}

/** Arrows between two cards of one board, drawn and removed from the graph, each with an Undo. */
export function useArrows(fs: BoardFs | null, setSay: NotesUi["setSay"]): Arrows {
  const [n, setN] = useState(0);
  return useMemo(() => {
    const run = async (failed: string, f: (fs: BoardFs) => Promise<boolean>) => {
      if (!fs) return false;
      try {
        return await f(fs);
      } catch (e) {
        console.error(failed, e);
        setSay({ text: failed });
        return false;
      } finally {
        setN((was) => was + 1);
      }
    };
    const undo = (board: string, f: (text: string) => string | null) => () => {
      setSay(null);
      void run("Couldn't undo it", async (to) => (await change(to, board, f)) !== null);
    };
    return {
      n,
      draw: (board, from, to) =>
        run("Couldn't draw the arrow", async (on) => {
          const did = await change(on, board, (t) => withArrow(t, from, to));
          if (!did) setSay({ text: "One of these cards is no longer on the board" });
          else if (did.before === did.after) setSay({ text: "An arrow joins them already" });
          else setSay({ text: `Drew an arrow from ${name(from)} to ${name(to)} on ${board}`, undo: undo(board, (t) => withoutArrow(t, from, to)?.text ?? null) });
          return did !== null;
        }),
      cut: (board, one, other) =>
        run("Couldn't remove the arrow", async (on) => {
          let cut: unknown[] = [];
          const did = await change(on, board, (t) => {
            const r = withoutArrow(t, one, other);
            cut = r?.cut ?? [];
            return r?.text ?? null;
          });
          if (!did || cut.length === 0) setSay({ text: "That arrow is no longer there" });
          else setSay({ text: `Removed the arrow between ${name(one)} and ${name(other)}`, undo: undo(board, (t) => putArrows(t, cut)) });
          return cut.length > 0;
        }),
    };
  }, [fs, n, setSay]);
}
