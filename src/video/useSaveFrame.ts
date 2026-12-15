import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useEffect, useRef } from "react";
import type { Edge } from "@xyflow/react";
import type { Rect } from "../board/geometry";
import { nodeRect } from "../board/model/rects";
import type { BoardNode } from "../board/types";
import { addStill } from "../media/result";
import { loadBoard, pushBoard } from "../store/boards";
import type { BoardFs } from "../store/fs";
import type { BoardState } from "../store/live";
import { stillName } from "../store/still";
import { lengthText } from "./playback";
import type { Playback } from "./PlaybackContext";
import { stillHost, stillWords } from "./stills";

type Opts = {
  fs: BoardFs | null;
  board: string;
  latest: MutableRefObject<BoardState>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  playback: Playback;
  /** Brings the video and its new picture into view together. */
  showBoth(video: Rect, still: Rect): void;
  notice(text: string): void;
};

/** Save frame: the frame on screen becomes a picture card beside its video, joined by an arrow; one step of ⌘Z. */
export function useSaveFrame(opts: Opts): (id: string) => void {
  const { fs, board, latest, setNodes, setEdges, notice } = opts;
  const now = useRef(opts);
  now.current = opts;
  /** This board is still the one on screen. */
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  return useCallback((id: string) => {
    const host = stillHost();
    const n = latest.current.nodes.find((x) => x.id === id);
    if (!host || !fs || n?.type !== "media") return;
    // A playing card pauses on the frame it shows at the press.
    const time = now.current.playback.frameTime(id);
    if (time === null) return notice("This video can't be played here, so there is no frame to save.");
    const { file } = n.data;
    const save = async () => {
      const job = `still-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const got = await host.save(job, board, file, time, stillName(file, time));
      const place = (s: BoardState) => addStill(s.nodes, s.edges, { origin: id, file: got.file, bytes: got.size, time }, (f) => fs.fileUrl(`${board}/${f}`));
      // The board was left while the frame was read: the card goes into its folder.
      if (!live.current) {
        const b = await loadBoard(fs, board);
        const r = place(b);
        const saved = await pushBoard(fs, board, r.nodes, r.edges, b.known, b.base);
        if (saved.error) throw saved.error;
        return;
      }
      const r = place(latest.current);
      setNodes(r.nodes);
      setEdges(r.edges);
      latest.current = { nodes: r.nodes, edges: r.edges };
      notice(`Saved the frame at ${lengthText(time)}.`);
      now.current.showBoth(nodeRect(r.nodes, id), nodeRect(r.nodes, r.id));
    };
    void save().catch((e: unknown) => {
      console.warn("could not save the frame", e);
      notice(stillWords(String(e).replace(/^Error: /, "")));
    });
  }, [fs, board, latest, setNodes, setEdges, notice]);
}
