import type { Edge } from "@xyflow/react";
import { useEdgesState, useNodesState } from "@xyflow/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { buildBoard, scanBoard } from "../store/boards";
import type { BoardFs } from "../store/fs";
import { boardHistory, commitPending, readVersion, type Version } from "../store/history";
import type { Old, Restored } from "../store/sync";
import type { BoardNode } from "./types";
import { versionWhen } from "./historyRows";

type Opts = {
  /** Null keeps the board in memory only: there is no history. */
  fs: BoardFs | null;
  board: string;
  /** Writes what is still unsaved. */
  flush(): Promise<void>;
  restore(old: Old, item?: string): Promise<Restored>;
  /** What came of a restore; `undo`: it can be taken back. */
  say(text: string, undo: boolean): void;
};
/** "failed": the history could not be read. */
export type HistoryState = "loading" | "on" | "off" | "nogit" | "other" | "failed";
/** The version on screen. `old` is null while it is read, or when it cannot be shown (`broken`). */
export type Viewing = { version: Version; old: Old | null; broken: boolean };

const SAID: Record<Exclude<Restored, "done">, string> = {
  same: "Nothing to restore: it is the same now",
  broken: "That version can't be restored: its board file is broken",
  missing: "Not restored: what it connects to is gone",
  closed: "Couldn't restore",
};

/** The history menu and the old version it shows. While one is shown the board itself is not touched. */
export function useHistory(opts: Opts) {
  const { fs, board } = opts;
  const ref = useRef(opts);
  ref.current = opts;
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<HistoryState>("loading");
  const [versions, setVersions] = useState<Version[]>([]);
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const [busy, setBusy] = useState(false);
  const [startFailed, setStartFailed] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState<BoardNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  // The version asked for last; one that loads late is dropped.
  const wanted = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!fs) return;
    try {
      const h = await fs.history();
      if (h.repo) setVersions(await boardHistory(h.repo, board));
      setState(h.state);
    } catch (e) {
      console.error("could not read the history", e);
      setState("failed");
    }
  }, [fs, board]);

  // Open, the list follows what is committed meanwhile (Claude at work).
  useEffect(() => {
    if (!open || !fs) return;
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = fs.watch(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 300);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [open, fs, load]);

  const back = useCallback(() => {
    wanted.current = null;
    setViewing(null);
    setNodes([]);
    setEdges([]);
  }, [setNodes, setEdges]);

  const show = useCallback(async (version: Version) => {
    if (!fs) return;
    wanted.current = version.id;
    let old: Old | null = null;
    let shown: { nodes: BoardNode[]; edges: Edge[] } = { nodes: [], edges: [] };
    try {
      const { repo } = await fs.history();
      const read = repo && (await readVersion(repo, version));
      // Pictures come from the folder as it is now; words and places from the version.
      const now = await scanBoard(fs, board);
      if (read) {
        // Git hands names out composed; board.json may hold them the way the disk does.
        const md = new Map([...read.md].flatMap(([f, text]) => [f, f.normalize("NFD")].map((k): [string, string] => [k, text])));
        const b = buildBoard(fs, board, read.board, { ...now, md });
        if (read.board !== null && !b.broken) {
          old = read;
          // Nothing plays or copies in an old version.
          shown = { nodes: b.nodes.map((n) => (n.type === "media" ? { ...n, data: { ...n.data, play: undefined } } : n)), edges: b.edges };
        }
      }
    } catch (e) {
      console.error("could not read that version", e);
    }
    if (wanted.current !== version.id) return;
    setNodes(shown.nodes);
    setEdges(shown.edges);
    setViewing({ version, old, broken: old === null });
  }, [fs, board, setNodes, setEdges]);

  const start = useCallback(async () => {
    if (!fs) return;
    setBusy(true);
    setStartFailed(false);
    try {
      await ref.current.flush();
      await (await fs.history()).start();
      await (await fs.history()).locked((repo) => commitPending(repo));
    } catch (e) {
      console.error("could not turn on the history", e);
      setStartFailed(true);
    }
    await load();
    setBusy(false);
  }, [fs, load]);

  /** The board as it is goes into the history first, then the older version is brought back as an edit of the user's. */
  const restore = useCallback(async (item?: { id: string; noun: string }) => {
    const old = viewing?.old;
    if (!fs || !viewing || !old) return;
    setBusy(true);
    let r: Restored = "closed";
    try {
      await ref.current.flush();
      r = await (await fs.history()).locked(async (repo) => {
        await commitPending(repo);
        const done = await ref.current.restore(old, item?.id);
        const at = versionWhen(viewing.version.at);
        // "Today" will not be today for long.
        const when = at.replace(/^(Today|Yesterday) /, () => `${new Date(viewing.version.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} `);
        if (done === "done") await commitPending(repo, "user", { board, text: `Restored the ${item?.noun ?? "board"} from ${when}` }).catch((e: unknown) => console.error("could not add to the history", e));
        return done;
      });
    } catch (e) {
      console.error("could not restore", e);
    }
    setBusy(false);
    if (r === "done") {
      back();
      setOpen(false);
    }
    ref.current.say(r === "done" ? `Restored the ${item?.noun ?? "board"}` : SAID[r], r === "done");
  }, [fs, board, viewing, back]);

  return { open, setOpen, state, versions, viewing, busy, startFailed, nodes, setNodes, onNodesChange, edges, setEdges, onEdgesChange, show, back, start, restore };
}
export type HistoryView = ReturnType<typeof useHistory>;
