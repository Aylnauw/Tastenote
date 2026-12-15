import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction, useEffect, useRef, useState } from "react";
import type { Edge } from "@xyflow/react";
import { focusSoon } from "../board/dom";
import type { Rect } from "../board/geometry";
import { linkTitle } from "../board/inspector";
import { nodeRect } from "../board/model/rects";
import type { BoardNode } from "../board/types";
import { withPreview } from "../ingest/place";
import { isHttpUrl } from "../ingest/rules";
import type { BoardFs } from "../store/fs";
import type { BoardState } from "../store/live";
import { titleOf } from "../web/pageCard";
import type { MediaAsk } from "../web/useWebPanel";
import type { Request } from "./host";
import { addResult, resultKind } from "./result";
import { mediaQueue, openBoardTakes } from "./store";

type Opts = {
  fs: BoardFs | null;
  board: string;
  canvasEl: RefObject<HTMLElement | null>;
  latest: MutableRefObject<BoardState>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  /** The web panel stands beside the board. */
  panelOpen: boolean;
  clearOfPanel(rect: Rect): void;
  notice(text: string): void;
};

/** Save media: the window for one page, and the card that arrives on the board when its download is done. */
export function useSaveMedia(opts: Opts) {
  const { fs, board, canvasEl, latest, setNodes, setEdges, notice } = opts;
  const now = useRef(opts);
  now.current = opts;
  const [asked, ask] = useState<MediaAsk | null>(null);

  const askFromCard = (id: string) => {
    const n = latest.current.nodes.find((x) => x.id === id);
    if (n?.type !== "media" || n.data.kind !== "Link" || !n.data.source || !isHttpUrl(n.data.source)) return;
    ask({ url: n.data.source, origin: id, title: titleOf(n.data.mdText) ?? linkTitle(n.data), picture: n.data.src });
  };
  const start = (title: string, request: Request) => {
    const { origin, url } = asked!;
    ask(null);
    focusSoon(canvasEl.current);
    mediaQueue()?.add({ board, origin, source: url, title, request });
  };

  useEffect(() => {
    if (!fs) return;
    return openBoardTakes(board, (job, got) => {
      const { panelOpen, clearOfPanel } = now.current;
      const r = addResult(latest.current.nodes, latest.current.edges, job, got, (f) => fs.fileUrl(`${board}/${f}`), undefined, panelOpen);
      setNodes(r.nodes);
      setEdges(r.edges);
      // The next one to arrive must see this card, rendered or not.
      latest.current = { nodes: r.nodes, edges: r.edges };
      notice(`Saved ${got.file}.`);
      // Beside the panel the new card is brought into view.
      if (panelOpen) clearOfPanel(nodeRect(r.nodes, r.id));
      if (resultKind(job) !== "Video") return;
      fs.makePreview(board, got.file).then(
        (ok) => ok && setNodes((ns) => withPreview(ns, got.file, fs.fileUrl(`${board}/.thumbs/${got.file}.png`))),
        (e: unknown) => console.error("preview failed:", got.file, e),
      );
    });
  }, [fs, board, latest, setNodes, setEdges, notice]);

  return { asked, ask, askFromCard, start, cancel: () => ask(null) };
}
