import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { XYPosition } from "@xyflow/react";
import type { Edge } from "@xyflow/react";
import { NOTICE_MS, useNoticeTimer } from "../board/noticeTimer";
import type { BoardNode, MediaData } from "../board/types";
import type { BoardFs } from "../store/fs";
import { dataTransferToIncoming, type DataLike, dropToIncoming, type Ingested, pasteToIncoming, planPaths } from "./fromDataTransfer";
import { type Clip, readClip } from "./native";
import { copyingIds, dropCopying, dropEdgesOf, fillCopied, type Incoming, placeCopying, placeIncoming, withPreview } from "./place";
import { skippedText } from "./rules";
import { liveHost, pageSize } from "../live/live";

type Opts = {
  /** null: nothing can be added (loading placeholder, ?stress). */
  fs: BoardFs | null;
  board: string;
  canvas: RefObject<HTMLElement | null>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  /** Edges are cleaned up when a copy fails. */
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  /** The cards now on the board. */
  nodes(): BoardNode[];
  screenToFlowPosition(p: XYPosition): XYPosition;
  /** File names the current cards use. */
  taken(): Set<string>;
};

const PREVIEWED = new Set(["Video", "PSD", "AI"]);

/** Focus in a text field: Cmd+V belongs to it. */
const typing = (el: Element | null) => !!el?.closest("input, textarea, [contenteditable]:not([contenteditable='false']), .wp, .pvd");

/** Copies what is read now, since a DataTransfer is emptied once its event returns. */
const snapshot = (dt: DataTransfer | null): DataLike => {
  const files = dt ? Array.from(dt.files) : [];
  const data: Record<string, string> = {};
  for (const t of ["text/uri-list", "text/plain"]) data[t] = dt?.getData(t) ?? "";
  return { files, getData: (t) => data[t] ?? "" };
};

/** `live`: false once the board's view is gone (renamed, switched); then nothing more is copied or previewed. */
type Target = { fs: BoardFs; board: string; setNodes: Dispatch<SetStateAction<BoardNode[]>>; taken(): Set<string>; live?(): boolean };

/** Builds the Quick Look preview of a Video, PSD or AI card's file in the background. */
function previewLater({ fs, board, setNodes, live }: Target, kind: string, file: string) {
  if (!PREVIEWED.has(kind) || live?.() === false) return;
  fs.makePreview(board, file).then(
    (ok) => ok && setNodes((ns) => withPreview(ns, file, fs.fileUrl(`${board}/.thumbs/${file}.png`))),
    (e) => console.error("preview failed:", file, e),
  );
}

/**
 * Places cards for `items` at `at` (names checked against the cards and the board folder), then
 * builds the Quick Look preview of each Video, PSD and AI card in the background.
 */
export async function addIncoming(
  { fs, board, setNodes, taken, live }: Target,
  items: Incoming[],
  at: XYPosition,
  free: boolean | "nudge" = false,
): Promise<void> {
  if (items.length === 0) return;
  const names = new Set(taken());
  try {
    for (const e of await fs.list(board)) names.add(e.name);
  } catch {
    /* no listing: the cards' names are all we know */
  }
  setNodes((ns) => placeIncoming(ns, items, at, { fileUrl: (f) => fs.fileUrl(`${board}/${f}`), taken: names, free, ...(liveHost() ? { page: pageSize } : {}) }));
  for (const item of items) if (item.type === "file") previewLater({ fs, board, setNodes, taken, live }, item.kind, item.imported.file);
}

/**
 * A "Copying" card per accepted file at once, each filled when its copy ends (a failed copy removes
 * its card and the edges on it, and is named in the skipped notice). Copies run one by one. Once
 * `live()` is false nothing more is copied and nothing is filled: the files already copied stay in
 * the folder and show in the Inbox.
 */
export async function copyPaths(
  { fs, board, setNodes, taken, live }: Target & { live(): boolean },
  { setEdges, nodes }: { setEdges: Dispatch<SetStateAction<Edge[]>>; nodes(): BoardNode[] },
  accept: { path: string; name: string; kind: MediaData["kind"] }[],
  skipped: string[],
  at: XYPosition,
  show: (text: string) => void,
): Promise<void> {
  if (accept.length === 0) return;
  // Tokens are made here, outside the updater, so each copy finds its own card later (ids get reused).
  const tokens = accept.map(() => crypto.randomUUID());
  setNodes((ns) => placeCopying(ns, accept.map((a, i) => ({ name: a.name, kind: a.kind, token: tokens[i] })), at));
  const failed: string[] = [];
  for (const [i, item] of accept.entries()) {
    if (!live()) return;
    const token = tokens[i];
    let imported;
    try {
      imported = await fs.importFile(board, item.path);
    } catch (e) {
      if (!String(e).includes("not a file")) console.error("import failed:", e);
      if (live()) {
        const ids = copyingIds(nodes(), token);
        setNodes((ns) => dropCopying(ns, token));
        setEdges((es) => dropEdgesOf(es, ids));
      }
      failed.push(item.name);
      continue;
    }
    if (!live()) return;
    const file = imported.file;
    setNodes((ns) => fillCopied(ns, token, imported, (f) => fs.fileUrl(`${board}/${f}`)));
    previewLater({ fs, board, setNodes, taken, live }, item.kind, file);
  }
  if (failed.length > 0 && live()) show(skippedText([...skipped, ...failed]));
}

/**
 * Drop on the canvas and Cmd+V (outside text fields) add cards; skipped files show a notice.
 * `show` puts any one-line notice up the same way. `paste(at)` is ⌘V for a menu: what is on the pasteboard, put at `at`.
 */
export function useIngest(opts: Opts): { notice: string | null; show(text: string): void; paste(at: XYPosition): void } {
  const ref = useRef(opts);
  ref.current = opts;
  /** An object, so the same words said again start their time anew. */
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  const pointer = useRef<XYPosition | null>(null);

  // False once this board's view unmounts (Board is keyed by board name, so a rename or switch remounts it).
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const pasteRef = useRef<(at: XYPosition) => void>(() => {});
  const paste = useCallback((at: XYPosition) => pasteRef.current(at), []);
  const show = useCallback((text: string) => setNotice({ text }), []);
  useNoticeTimer(notice, NOTICE_MS, () => setNotice(null));

  useEffect(() => {
    const el = opts.canvas.current;
    if (!el) return;

    const place = async (read: (fs: BoardFs, board: string) => Promise<Ingested>, at: XYPosition) => {
      const { fs, board, setNodes, taken } = ref.current;
      if (!fs) return;
      const r = await read(fs, board);
      const text = r.notice ?? (r.skipped.length > 0 ? skippedText(r.skipped) : null);
      if (text) show(text);
      await addIncoming({ fs, board, setNodes, taken, live: () => live.current }, r.items, at);
    };

    // Dropped or pasted file paths: see copyPaths.
    const copy = async (paths: string[], at: XYPosition) => {
      const { fs, board, setNodes, setEdges, nodes, taken } = ref.current;
      if (!fs) return;
      const plan = planPaths(paths);
      if (plan.skipped.length > 0) show(skippedText(plan.skipped));
      await copyPaths({ fs, board, setNodes, taken, live: () => live.current }, { setEdges, nodes }, plan.accept, plan.skipped, at, show);
    };

    // Reads the pasteboard first: file paths go to copyPaths, anything else to the usual flow.
    const placeFrom = async (which: "drag" | "general", at: XYPosition, rest: (clip: () => Promise<Clip | null>) => (fs: BoardFs, board: string) => Promise<Ingested>) => {
      let clip: Clip | null = null;
      let error: unknown;
      try {
        clip = await readClip(which);
      } catch (e) {
        error = e;
      }
      if (clip && clip.paths.length > 0) return copy(clip.paths, at);
      return place(
        rest(async () => {
          if (error !== undefined) throw error;
          return clip;
        }),
        at,
      );
    };

    // Where a paste lands: the last pointer position on the canvas, else its centre.
    const pasteAt = () => {
      const r = el.getBoundingClientRect();
      const p = pointer.current;
      const inside = p && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
      return ref.current.screenToFlowPosition(inside ? p : { x: r.left + r.width / 2, y: r.top + r.height / 2 });
    };

    // Always cancelled, so the webview never opens a dropped file; nothing is added without fs.
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = ref.current.fs ? "copy" : "none";
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      if (!ref.current.fs) return;
      const at = ref.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const dt = snapshot(e.dataTransfer);
      void placeFrom("drag", at, (read) => (fs, board) => dropToIncoming(read, dt, fs, board)).catch((err) => console.error("drop failed:", err));
    };
    // Anywhere else in the window a drop would make the webview open the file; stop it and add nothing.
    const outside = (e: DragEvent) => !(e.target instanceof Node && el.contains(e.target));
    const onWindowDragOver = (e: DragEvent) => {
      if (!outside(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
    };
    const onWindowDrop = (e: DragEvent) => {
      if (outside(e)) e.preventDefault();
    };
    const onPointerMove = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
    };
    // In Tauri, Cmd+V reads the general pasteboard (paths, images); the browser uses the paste event below.
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTauri() || !ref.current.fs) return;
      // Holding Cmd+V would paste once per auto-repeat.
      if (e.repeat) return;
      if (e.key.toLowerCase() !== "v" || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (typing(document.activeElement)) return;
      e.preventDefault();
      void placeFrom("general", pasteAt(), (read) => (fs, board) => pasteToIncoming(read, fs, board)).catch((err) => console.error("paste failed:", err));
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTauri() || !ref.current.fs || typing(document.activeElement)) return;
      e.preventDefault();
      const dt = snapshot(e.clipboardData);
      void place((fs, board) => dataTransferToIncoming(dt, fs, board), pasteAt()).catch((err) => console.error("paste failed:", err));
    };

    pasteRef.current = (at) => {
      const done = isTauri()
        ? placeFrom("general", at, (read) => (fs, board) => pasteToIncoming(read, fs, board))
        // The browser (tests) gives the words only.
        : navigator.clipboard.readText().then((text) => {
            const dt = new DataTransfer();
            dt.setData("text/plain", text);
            const taken = snapshot(dt);
            return place((fs, board) => dataTransferToIncoming(taken, fs, board), at);
          });
      void done.catch((err) => console.error("paste failed:", err));
    };
    el.addEventListener("dragover", onDragOver);
    el.addEventListener("drop", onDrop);
    window.addEventListener("dragover", onWindowDragOver);
    window.addEventListener("drop", onWindowDrop);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      el.removeEventListener("dragover", onDragOver);
      el.removeEventListener("drop", onDrop);
      window.removeEventListener("dragover", onWindowDragOver);
      window.removeEventListener("drop", onWindowDrop);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, [opts.canvas, show]);

  return { notice: notice?.text ?? null, show, paste };
}
