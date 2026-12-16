// Links without a picture, pasted now or saved before: their pages are loaded out of sight, one at a
// time, for the card's picture and title. A page that does not load is tried again the next time the app starts.

import { useEffect, useRef } from "react";
import type { Cards } from "../store/sync";
import type { BoardNode, MediaData } from "../board/types";
import type { BoardFs } from "../store/fs";
import { isHttpUrl } from "../ingest/rules";
import { isLivePage } from "../live/live";
import { webHost } from "./host";
import { withTitle, withTitleLine } from "./pageCard";

/** Links tried since the app started, as "board/file". */
const tried = new Set<string>();
/** The panel gives this card its picture: its page is not loaded a second time. */
export const picturedByPanel = (board: string, file: string) => void tried.add(`${board}/${file}`);

/** The cards change for the link whose md is `file`. */
export const onCard = (file: string, f: (d: MediaData) => MediaData): Cards => (s) => {
  let hit = false;
  const nodes = s.nodes.map((n): BoardNode => {
    if (n.type !== "media" || n.data.file !== file) return n;
    const data = f(n.data);
    if (data === n.data) return n;
    hit = true;
    return { ...n, data };
  });
  return hit ? { ...s, nodes } : s;
};

/** A card with the picture at `src` (and the page's title) on it; `title` null: the page did not load. */
export function pictured(d: MediaData, src: string, title: string | null): MediaData {
  const { fetch: _f, ...rest } = d;
  if (title === null) return d.fetch ? rest : d;
  const out = withTitle(rest, title);
  // A card without a picture takes this one's shape.
  return out.src === src ? out : { ...out, src, ...(out.src === "" ? { fit: true as const } : {}) };
}

export function usePageCards(fs: BoardFs | null, board: string, nodes: BoardNode[], apply: (cards: Cards) => void) {
  const busy = useRef(new Set<string>());
  const live = useRef(true);
  const latest = useRef(apply);
  latest.current = apply;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    const host = webHost();
    if (!host || !fs) return;
    for (const n of nodes) {
      if (n.type !== "media" || n.data.kind !== "Link" || isLivePage(n.data)) continue;
      const { file, source, fetch, src, missing } = n.data;
      if (!source || !isHttpUrl(source) || busy.current.has(file)) continue;
      if (!fetch && (src || missing || tried.has(`${board}/${file}`))) continue;
      tried.add(`${board}/${file}`);
      busy.current.add(file);
      void host
        .card(source, board, file)
        .catch((e: unknown) => {
          console.error("could not picture the page", e);
          return null;
        })
        .then(async (title) => {
          busy.current.delete(file);
          if (live.current) return latest.current(onCard(file, (d) => pictured(d, fs.fileUrl(`${board}/.thumbs/${file}.png`), title)));
          // The board was left meanwhile: the title goes into its md, if the board and the card are still there.
          if (title === null) return;
          const md = await fs.readText(`${board}/${file}`);
          if (md !== null) await fs.swapText(`${board}/${file}`, md, withTitleLine(md, title));
        })
        .catch((e: unknown) => console.error("could not keep the page's title", e));
    }
  }, [fs, board, nodes]);
}
