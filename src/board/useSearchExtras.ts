import { type MutableRefObject, useCallback, useEffect, useState } from "react";
import { lookHost } from "../look/host";
import type { BoardFs } from "../store/fs";
import type { BoardState } from "../store/live";
import { boardLooks, type Look } from "../store/look";
import { type Line, parseTranscript, TRANSCRIPTS_DIR, transcriptName } from "../store/transcript";

type Opts = {
  fs: BoardFs | null;
  board: string;
  latest: MutableRefObject<BoardState>;
  /** The board's transcript files. */
  transcripts: Parameters<typeof transcriptName>[0];
  searching: boolean;
  flush(): Promise<unknown>;
};

/** What ⌘K searches besides the board itself, by card: what is said in it, and what it looks like. */
export function useSearchExtras({ fs, board, latest, transcripts, searching, flush }: Opts) {
  // Read when ⌘K opens.
  const [said, setSaid] = useState<ReadonlyMap<string, Line[]>>(() => new Map());
  useEffect(() => {
    if (!searching || !fs) return;
    let live = true;
    const cards = latest.current.nodes.flatMap((n) => {
      const name = n.type === "media" && (n.data.kind === "Video" || n.data.kind === "Audio") ? transcriptName(transcripts, n.data.file) : undefined;
      return name ? [{ id: n.id, name }] : [];
    });
    void Promise.all(cards.map(async (c) => {
      const text = await fs.readText(`${board}/${TRANSCRIPTS_DIR}/${c.name}`).catch(() => null);
      return [c.id, (text && parseTranscript(text)?.lines) || []] as const;
    })).then((all) => live && setSaid(new Map(all)));
    return () => {
      live = false;
    };
  }, [searching, transcripts, fs, board, latest]);

  // Read once ⌘K is asked for a color.
  const [looks, setLooks] = useState<ReadonlyMap<string, Look>>(() => new Map());
  const askLooks = useCallback(() => {
    const run = lookHost();
    if (!run || !fs) return;
    void flush()
      .then(() => boardLooks(fs, run, board))
      .then((all) => {
        const of = new Map(all.map((s) => [s.file, s.look]));
        setLooks(new Map(latest.current.nodes.flatMap((n) => (n.type === "media" && of.has(n.data.file) ? [[n.id, of.get(n.data.file)!] as const] : []))));
      })
      .catch((e: unknown) => console.warn("could not look at the board", e));
  }, [fs, board, latest, flush]);

  return { said, looks, askLooks };
}
