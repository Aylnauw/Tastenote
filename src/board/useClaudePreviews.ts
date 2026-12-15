import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";
import { withPreview } from "../ingest/place";
import { showsPreview } from "../store/format";
import type { BoardFs } from "../store/fs";
import type { BoardNode } from "./types";

const AR = 3 / 4;

/** Files of cards Claude added that still have no picture: the MCP server cannot make Quick Look previews, the app does. */
export function needsPreview(nodes: BoardNode[]): string[] {
  return nodes.flatMap((n) => (n.type === "media" && n.data.claude?.made && showsPreview(n.data) && n.data.src === "" && !n.data.missing && !n.data.copying ? [n.data.file] : []));
}

/** Makes those previews, one at a time and once per file. A card still in the default shape then takes its picture's (`fit`). */
export function useClaudePreviews(fs: BoardFs | null, board: string, nodes: BoardNode[], setNodes: Dispatch<SetStateAction<BoardNode[]>>) {
  const tried = useRef(new Set<string>());
  const tail = useRef<Promise<void>>(Promise.resolve());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!fs) return;
    for (const file of needsPreview(nodes)) {
      if (tried.current.has(file)) continue;
      tried.current.add(file);
      tail.current = tail.current.then(async () => {
        if (!alive.current) return;
        try {
          if (!(await fs.makePreview(board, file)) || !alive.current) return;
          setNodes((ns) => withPreview(ns.map((n) => (n.type === "media" && n.data.file === file && n.data.ar === AR ? { ...n, data: { ...n.data, fit: true } } : n)), file, fs.fileUrl(`${board}/.thumbs/${file}.png`)));
        } catch (e) {
          console.error("preview failed:", file, e);
        }
      });
    }
  }, [fs, board, nodes, setNodes]);
}
