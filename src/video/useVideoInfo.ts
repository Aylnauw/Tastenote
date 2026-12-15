import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";
import type { BoardFs } from "../store/fs";
import type { BoardNode } from "../board/types";
import { readVideoInfo, type VideoInfo } from "./mp4";

/** Gives each card that can play its original, and has no `video` yet, what was already read for its file. */
export function withKnownVideo(nodes: BoardNode[], known: Map<string, VideoInfo | null>): BoardNode[] {
  const need = (n: BoardNode) => n.type === "media" && !!n.data.play && !n.data.video && !!known.get(n.data.file);
  if (!nodes.some(need)) return nodes;
  return nodes.map((n) => (need(n) && n.type === "media" ? ({ ...n, data: { ...n.data, video: known.get(n.data.file)! } } as BoardNode) : n));
}

/**
 * Fills `video` (frame count and fps) for cards that can play their original. Each file is read
 * once per board and the answer is kept, so a card added again later gets it at once; a file that gives
 * no answer (not mp4/mov, damaged) is not asked again.
 */
export function useVideoInfo(fs: BoardFs | null, board: string, nodes: BoardNode[], setNodes: Dispatch<SetStateAction<BoardNode[]>>) {
  const known = useRef(new Map<string, VideoInfo | null>());
  useEffect(() => {
    known.current = new Map();
  }, [board]);
  useEffect(() => {
    if (!fs) return;
    if (withKnownVideo(nodes, known.current) !== nodes) setNodes((ns) => withKnownVideo(ns, known.current));
    for (const n of nodes) {
      if (n.type !== "media" || n.data.kind === "Audio" || !n.data.play || n.data.video || n.data.missing) continue;
      const { file, bytes } = n.data;
      const memo = known.current; // this board's; a read that ends after a switch writes to its own
      if (memo.has(file)) continue;
      memo.set(file, null); // asked; the answer replaces this
      const rel = `${board}/${file}`;
      const size = bytes ? Promise.resolve(bytes) : fs.list(board).then((es) => es.find((e) => e.name === file)?.size ?? 0);
      void size
        .then((s) => (s > 0 ? readVideoInfo((offset, length) => fs.readRange(rel, offset, length), s) : null))
        .catch(() => null)
        .then((video) => {
          if (!video) return;
          memo.set(file, video);
          setNodes((ns) => ns.map((m) => (m.type === "media" && m.data.file === file && !m.data.video ? { ...m, data: { ...m.data, video } } : m)));
        });
    }
  }, [fs, board, nodes, setNodes]);
}
