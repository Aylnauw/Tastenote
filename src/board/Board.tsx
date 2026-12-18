import { type CSSProperties, type MutableRefObject, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import type { Hex } from "./model/color";
import type { ShapeForm } from "./types";
import { flushSync } from "react-dom";
import { ConnectionMode, type Edge, ReactFlow, SelectionMode, useEdgesState, useNodesState, useReactFlow, type XYPosition } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
// Every stylesheet of the window, in the order their rules build on each other; the components' own imports do not change it.
import "./board.css";
import "../wiki/wiki.css";
import "../speech/speech.css";
import "../look/look.css";
import "../graph/graph.css";
import "./pins/pins.css";
import "../web/web.css";
import "../media/media.css";
import "../audio/audio.css";

import type { BoardCounts, LoadedBoard } from "../store/boards";
import type { ClaudeMark } from "../store/changes";
import { bondOf, type End, endText, type IdeaKey, plain, splitIdea, type Thing } from "../store/connect";
import { unusedItems } from "../store/format";
import type { BoardFs } from "../store/fs";
import type { GraphNode } from "../store/graph";
import type { Idea } from "../store/ideas";
import { boardLink, parseRefUrl, type RefTarget } from "../store/refLinks";
import type { Cards, Held } from "../store/sync";
import { useAutosave } from "../store/useAutosave";
import { openPageName } from "../store/wiki";
import { pageNameFrom } from "../store/wikiEdit";

import { GraphView } from "../graph/GraphView";
import { isHttpUrl } from "../ingest/rules";
import { useInbox } from "../ingest/useInbox";
import { useIngest } from "../ingest/useIngest";
import { lookHost } from "../look/host";
import { LookPanel } from "../look/LookPanel";
import { lookStore, onSelected } from "../look/state";
import { Downloads } from "../media/Downloads";
import { mediaHost } from "../media/host";
import { SaveMedia } from "../media/SaveMedia";
import { mediaQueue, setMediaNotice } from "../media/store";
import { useSaveMedia } from "../media/useSaveMedia";
import { openInBrowser } from "../openInBrowser";
import { TranscriptPanel } from "../speech/TranscriptPanel";
import { PlaybackContext, usePlayback } from "../video/PlaybackContext";
import { StillContext, stillHost } from "../video/stills";
import { useSaveFrame } from "../video/useSaveFrame";
import { useVideoInfo } from "../video/useVideoInfo";
import { webHost } from "../web/host";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SavedContext } from "../web/saved";
import { usePageCards } from "../web/usePageCards";
import { useWebPanel } from "../web/useWebPanel";
import { WebPanel } from "../web/WebPanel";
import { Connections } from "../wiki/Connections";
import { ConnectPicker } from "../wiki/ConnectPicker";
import { DockHead } from "../wiki/DockHead";
import { IdeasPanel } from "../wiki/IdeasPanel";
import { jumpTo as jumpToPart, putOn } from "../wiki/jump";
import { PagesContext } from "../wiki/PageNode";
import { PagePanel } from "../wiki/PagePanel";
import { PagePicker } from "../wiki/PagePicker";
import { PageTree } from "../wiki/PageTree";
import { PageView } from "../wiki/PageView";
import type { RefChoice, RefLooks } from "../wiki/refs";
import { useConnect } from "../wiki/useConnect";
import { useIdeas } from "../wiki/useIdeas";
import { usePageActions } from "../wiki/usePageActions";
import { usePageHistory } from "../wiki/usePageHistory";
import type { NotesUi } from "../wiki/useWiki";

import { BoardGrid } from "./BoardGrid";
import { CANVAS, isLight, useBoardColor } from "./boardColor";
import { chromePadding } from "./chromePadding";
import { ItemChange, RecentChanges } from "./ClaudeChanges";
import { focusIsFree, focusNode, focusSelectedNode, focusSoon, motion, onFrames } from "./dom";
import { ConnectionLine, EdgeDefs } from "./edges/ElbowEdge";
import { askItem, EDIT_TEXT, RENAME_FRAME } from "./events";
import { FrameDraft } from "./FrameDraft";
import { HistoryMenu } from "./HistoryMenu";
import { versionWhen } from "./historyRows";
import { InboxCard } from "./InboxCard";
import { inspectorView } from "./inspector";
import { buildLayerTree, edgeLabel, keepRows, type LayerRow, nodeAriaLabel } from "./layers";
import { LeftPanel } from "./LeftPanel";
import { copyText } from "./mcpInfo";
import { arrowLook, setArrowStyle, sharedLook } from "./model/arrowStyle";
import { canDuplicate, setStyle, type StylePatch } from "./model/edit";
import { ancestorIds } from "./model/frames";
import { nodeRect } from "./model/rects";
import { pruneEdgeSelection, selectOnly } from "./model/selection";
import { CLAUDE } from "./model/thread";
import { FIT_INSETS, fitViewport } from "./model/viewport";
import { DropContext, ToolContext } from "./nodes/Handles";
import { inkPath } from "./nodes/InkNode";
import { edgeTypes, nodeTypes } from "./nodeTypes";
import { canLive, isLivePage, keyOf, liveHost, pageSize, SCREENS, shownOf, type ScreenName } from "../live/live";
import { type LiveActions, LiveContext } from "../live/LiveNode";
import { LivePages } from "../live/LivePages";
import { OpenPages } from "../live/OpenPages";
import { ChromeLogins } from "../web/ChromeLogins";
import { samePage } from "../web/address";
import { chromeHost, onSite } from "../web/chrome";
import { type OpenPage, openPages, searchOpen } from "../live/opened";
import { liveStore, useLive } from "../live/store";
import { videoOf } from "../web/sites";
import { pageFromLink, setLive, setWhole, sizeLive, withTitle } from "../web/pageCard";
import { onCard } from "../web/usePageCards";
import { type BoardNote, Notices, SaidNote } from "./Notices";
import { OldBoard } from "./OldBoard";
import { coveredSides, dockWidth, LEFT_W, READ_W, RIGHT_W, webPanelWidth } from "./panelSizes";
import { PinCard } from "./pins/PinCard";
import { PinList } from "./pins/PinList";
import { spotAt } from "./pins/spotAt";
import { PinContext, type PinSpot, type PinUi, usePins } from "./pins/usePins";
import { type MenuItem, PopMenu } from "./PopMenu";
import { RightPanel } from "./RightPanel";
import { ArrowControls } from "./StyleControls";
import type { SearchHit } from "./search";
import { SearchDialog } from "./SearchDialog";
import { SelectionBar } from "./SelectionBar";
import { boardMarkdown } from "./share";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { Titlebar } from "./Titlebar";
import { Toolbar } from "./Toolbar";
import { TooltipLayer } from "./Tooltip";
import { piecesOf } from "./toPage";
import type { BoardNode, BoardRef, InboxItem, MemoColor } from "./types";
import { ConfirmDialog } from "./ConfirmDialog";
import { canvasProps, initialUi, uiReducer, ZOOM_MAX, ZOOM_MIN } from "./uiState";
import { useAddItems } from "./useAddItems";
import { useArrows } from "./useArrows";
import { useBoardKeys } from "./useBoardKeys";
import { useBoardView } from "./useBoardView";
import { useCardDrag } from "./useCardDrag";
import { useClaudeNote, useUndoClaude } from "./useClaudeNote";
import { useClaudePreviews } from "./useClaudePreviews";
import { tidyIds, tidyUp } from "./model/tidy";
import { alignSelected, arrangeIds, geometryOf, setGeometry, setLocked, setView, spreadSelected } from "./model/arrange";
import { ArrangeRows, GeometryRows, VideoRows, ViewToggles } from "./Properties";
import { VideoViewer } from "../video/VideoViewer";
import { exportCard, exportFormats, exportProblem, showInFinder } from "./exportMedia";
import { revealInbox, trashInbox } from "../ingest/inbox";
import type { InboxActions } from "./LeftPanel";
import { useConnectArrows } from "./useConnectArrows";
import { useMovingLayer } from "./useMovingLayer";
import { useDrawTools } from "./useDrawTools";
import { useHistory } from "./useHistory";
import { useHistoryClose } from "./useHistoryClose";
import { useSearchExtras } from "./useSearchExtras";
import { SeenContext, useSeen } from "./useSeen";
import { useSourcePixels } from "./useSourcePixels";
import { useSync } from "./useSync";
import { useUndoSteps } from "./useUndoSteps";
import { writeUp } from "./writeUp";
import { ZoomChip } from "./ZoomChip";
import { nfc } from "../store/text";

type Props = {
  board: LoadedBoard;
  boards: BoardRef[];
  onOpenBoard(name: string): void;
  /** Resolves to an error text, or null once the board is renamed. */
  onRenameBoard(id: string, raw: string): Promise<string | null>;
  /** Resolves to an error text, or null once the board is in the Trash. */
  onDeleteBoard(id: string): Promise<string | null>;
  onBoardCounts(id: string): Promise<BoardCounts>;
  /** What the app said about the last rename or Trash move (and the ⌘Z that takes it back); null when it is not on show. */
  boardNote: BoardNote | null;
  /** ⌘Z / ⇧⌘Z reaches a board action: true once one took it. */
  onBoardUndo(dir: "undo" | "redo"): Promise<boolean>;
  /** Whether a board action has a step this way. */
  boardActionHas(dir: "undo" | "redo"): boolean;
  /** Whether the last rename or Trash move is newer than anything done on a board since. */
  boardActionFirst(): boolean;
  /** The board's own cards changed. */
  onBoardEdited(): void;
  /** Set to this board's flush, so the app can finish saving before it switches or closes. */
  saveRef: MutableRefObject<(() => Promise<void>) | null>;
  /** While set, this board never saves (its folder is being renamed or removed). Set by the app. */
  frozenRef: MutableRefObject<boolean>;
  /** Where the board is saved; null keeps it in memory only (loading placeholder, ?stress). */
  fs: BoardFs | null;
  /** Shows "Not saved" even while no save has failed (a save that is taking too long). */
  notSaved?: boolean;
  /** One line shown in the middle of the empty canvas (loading, load error); ingest notices sit above the toolbar. */
  notice?: string;
  /** Makes an "Untitled" board and opens it. */
  onNewBoard(): void;
  /** Boards opened before / after this one in this session. */
  canBack: boolean;
  canForward: boolean;
  onBack(): void;
  onForward(): void;
  /** The wiki: its pages, and the one shown in the board's place. */
  notes: NotesUi;
  /** What cards of any board look like, for the references on pages. */
  cards: RefLooks | null;
};

// Each node object gets its screen-reader name once; an unchanged node keeps the same object.
const labelled = new WeakMap<BoardNode, BoardNode>();
const withAriaLabel = (n: BoardNode): BoardNode => {
  let out = labelled.get(n);
  if (!out) {
    out = { ...n, ariaLabel: nodeAriaLabel(n) } as BoardNode;
    labelled.set(n, out);
  }
  return out;
};

const NO_IDS: string[] = [];
/** The ids as they were, while they name the same things in the same order. */
function useSameIds(ids: string[]): string[] {
  const was = useRef(ids);
  if (was.current.length !== ids.length || was.current.some((id, i) => id !== ids[i])) was.current = ids;
  return was.current;
}
/** The same for arrows: one whose ends were only moved keeps its object, so it is not drawn anew for its name. */
const labelledEdges = new WeakMap<Edge, Edge>();
const withEdgeLabel = (e: Edge, ariaLabel: string): Edge => {
  const was = labelledEdges.get(e);
  if (was?.ariaLabel === ariaLabel) return was;
  const out = { ...e, ariaLabel };
  labelledEdges.set(e, out);
  return out;
};

/** What the user has under their hands right now; an outside change leaves it alone until they let go. */
function holds(nodes: BoardNode[]): Held | null {
  const placed = new Set<string>();
  for (const n of nodes) if (n.dragging || n.resizing) for (const id of [n.id, ...ancestorIds(nodes, n.id)]) placed.add(id);
  const field = document.activeElement?.matches("textarea, input") ? document.activeElement : null;
  const writing = field?.closest<HTMLElement>(".react-flow__node")?.dataset.id;
  if (placed.size === 0 && !writing) return null;
  return {
    item: (id, unit) =>
      (placed.has(id) && (unit === "place" || unit === "size" || unit === "removed")) || (id === writing && ((unit.startsWith("data.") && unit !== "data.replies") || unit === "removed")),
  };
}

/** A selection box never leaves the browser's own text highlight on panel labels. */
const clearTextSelection = () => window.getSelection()?.removeAllRanges();

/** Where each board was left (zoom and position) while the app is open, so coming back lands there (Miro, FigJam). */
const VIEWPORTS = new Map<string, { x: number; y: number; zoom: number }>();

/** The file names of the board's media cards. */
const mediaFiles = (nodes: BoardNode[]) => nodes.flatMap((n) => (n.type === "media" ? [n.data.file] : []));

/** A card the video view opens: a video file that plays here. */
const viewable = (n: BoardNode): boolean => n.type === "media" && n.data.kind === "Video" && !!n.data.play && !n.data.missing && !n.data.copying;

export function Board(props: Props) {
  const { board, boards, onOpenBoard, onRenameBoard, onDeleteBoard, onBoardCounts, boardNote, onBoardUndo, boardActionHas, boardActionFirst, onBoardEdited } = props;
  const { saveRef, frozenRef, fs, notSaved = false, notice, onNewBoard, canBack, canForward, onBack, onForward, notes, cards } = props;
  const { page, beside } = notes;
  /** The page that covers the board: behind it the board takes no keys, no paste and no drop. One beside the board covers nothing. */
  const cover = beside ? null : page;
  const pageRef = useRef(page);
  pageRef.current = page;
  const coverRef = useRef(cover);
  coverRef.current = cover;

  const canvasEl = useRef<HTMLElement>(null);
  const [ui, dispatch] = useReducer(uiReducer, initialUi);
  const [nodes, setNodes, onNodesChange] = useNodesState<BoardNode>(board.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(board.edges);
  const latest = useRef({ nodes, edges });
  latest.current = { nodes, edges };
  const { setViewport, getViewport, fitView, screenToFlowPosition } = useReactFlow();
  const moving = useMovingLayer(canvasEl);
  const { centreOn, keepNewInView, revealIfHidden, revealFlowRect, jumpTo, clearOfPanel, clearOfReading, showBoth } = useBoardView(canvasEl, ui.leftOpen);

  /** Makes one item or arrow the selection; null leaves nothing selected. */
  const select = useCallback((id: string | null) => {
    setNodes((ns) => selectOnly(ns, id));
    setEdges((es) => selectOnly(es, id));
  }, [setNodes, setEdges]);
  const toSelectTool = useCallback(() => dispatch({ type: "tool", tool: "select" }), []);

  // ---- saving, changes from outside, undo ----

  const claude = useClaudeNote();
  // Saves and outside changes (Claude through the MCP server, an md edited by hand) go through one queue.
  const { save, inbox: looseFiles, changes, transcripts, revert, left, restore, takeFiles } = useSync({
    fs,
    board,
    frozenRef,
    nodes,
    get: () => latest.current,
    holds: () => holds(latest.current.nodes),
    // Several at once (a busy Claude): the newest is named, the panel lists them all.
    onChanges: (fresh) => claude.show({ rec: fresh[0] }),
    replace(s) {
      steps.recordStep(latest.current.nodes, latest.current.edges);
      flushSync(() => {
        setNodes(s.nodes);
        setEdges(s.edges);
      });
    },
    apply: (cards, change) => applyOutside(cards, change),
  });
  const { flush, failed: saveFailed } = useAutosave(fs !== null, nodes, edges, save);
  const steps = useUndoSteps({
    board: board.name,
    latest,
    setNodes,
    setEdges,
    onBoardUndo,
    boardActionHas,
    boardActionFirst,
    onBoardEdited,
    onRestoreStale: claude.closeOwn,
    revealIfHidden,
    revealFlowRect,
  });
  const { recordStep, deleteSelection } = steps;
  useEffect(() => recordStep(nodes, edges), [recordStep, nodes, edges]);
  /** A change made outside the board: md and file values into every undo step, the rest as one step. */
  function applyOutside(cards: Cards | null, change: Cards | null) {
    steps.recordOutside(cards, change);
    const both: Cards = (s) => {
      const c = cards ? cards(s) : s;
      return change ? change(c) : c;
    };
    const now = latest.current;
    // At once: the next save must find these changes on screen, or it would take them for deleted.
    flushSync(() => {
      setNodes((ns) => both({ nodes: ns, edges: now.edges }).nodes);
      setEdges((es) => both({ nodes: now.nodes, edges: es }).edges);
    });
  }
  const undoClaude = useUndoClaude({ revert, takeFiles, show: claude.show, close: claude.close, latest, setNodes, setEdges });
  useClaudePreviews(fs, board.name, nodes, setNodes);

  // ---- older versions of the board ----

  const hist = useHistory({
    fs,
    board: board.name,
    flush,
    restore,
    say(text, undo) {
      claude.show({ text, own: { undo } });
      steps.markRestore(undo);
    },
  });
  /** An older version is on screen: no key or click may reach the board behind it. */
  const viewing = hist.viewing !== null;
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  const closeHistory = useHistoryClose(hist, ".pop-menu, .search");
  useEffect(() => {
    if (viewing) toSelectTool();
  }, [viewing, hist.open, toSelectTool]);
  const oldPicked = useMemo(() => [...hist.nodes, ...hist.edges].filter((x) => x.selected).map((x) => x.id), [hist.nodes, hist.edges]);
  const oldItem = useMemo(() => {
    if (oldPicked.length !== 1) return null;
    const n = hist.nodes.find((x) => x.id === oldPicked[0]);
    const noun = !n ? "arrow" : n.type === "media" ? "card" : n.type === "memo" ? (n.data.look ?? "note") : n.type === "ink" ? "drawing" : (n.type ?? "item");
    return { id: oldPicked[0], noun };
  }, [hist.nodes, oldPicked]);

  usePageCards(viewing ? null : fs, board.name, nodes, (cards) => applyOutside(cards, null));
  const read = useSeen(fs, board.name, () => new Set(latest.current.nodes.flatMap((n) => (n.type === "comment" ? [n.id] : []))));

  // ---- what is selected ----

  const picked = useMemo(() => nodes.filter((n) => n.selected), [nodes]);
  const selectedNodeIds = useSameIds(useMemo(() => picked.map((n) => n.id), [picked]));
  // One source of truth for tree, canvas and inspector.
  const selectedIds = useSameIds(useMemo(() => [...selectedNodeIds, ...edges.filter((e) => e.selected).map((e) => e.id)], [selectedNodeIds, edges]));
  /** The one selected item, when it is the only one; the arrows beside it do not count. */
  const one = picked.length === 1 ? picked[0] : null;
  const oneMedia = one?.type === "media" ? one : null;
  const selectedVideo = useMemo(() => (oneMedia?.data.play && !oneMedia.data.missing ? { id: oneMedia.id, play: oneMedia.data.play } : null), [oneMedia]);
  /** A video or a sound, whose transcript can be read. */
  const soundCard = useMemo(() => {
    if (!oneMedia || (oneMedia.data.kind !== "Video" && oneMedia.data.kind !== "Audio") || oneMedia.data.copying) return null;
    const { name, file, missing } = oneMedia.data;
    return { id: oneMedia.id, name, file, missing };
  }, [oneMedia]);
  /** A card with a picture, to find others that look like it. */
  const lookCard = useMemo(() => {
    if (!oneMedia || oneMedia.data.kind === "Audio" || oneMedia.data.copying || oneMedia.data.missing || !oneMedia.data.src) return null;
    return { board: board.name, file: oneMedia.data.file, name: oneMedia.data.name };
  }, [oneMedia, board.name]);
  const selectedSource = oneMedia?.data.source || undefined;
  /** A web page whose media could be saved. */
  const selectedPage = oneMedia?.data.kind === "Link" && selectedSource && isHttpUrl(selectedSource) && mediaHost() ? oneMedia.id : null;
  /** The one selected card is a living page: its own bar stands in for the selection bar. */
  const livePage = oneMedia && isLivePage(oneMedia.data) ? oneMedia.id : null;
  const takesPin = !!oneMedia && !livePage && oneMedia.data.kind !== "Audio" && !oneMedia.data.copying;
  /** Set only when every selected node is a sticky memo: their color. */
  const barMemoColor = useMemo<MemoColor | Hex | "mixed" | undefined>(() => {
    if (picked.length === 0 || picked.some((n) => n.type !== "memo" || n.data.look)) return undefined;
    const colors = new Set(picked.map((n) => (n.type === "memo" && n.data.color) || "blue"));
    return colors.size === 1 ? [...colors][0] : "mixed";
  }, [picked]);
  const onMemoColor = useCallback((c: MemoColor | Hex) => setNodes((ns) => ns.map((n) => {
    if (!n.selected || n.type !== "memo" || n.data.look) return n;
    const { color: _old, ...rest } = n.data;
    return { ...n, data: c === "blue" ? rest : { ...rest, color: c } };
  })), [setNodes]);
  const onStyle = useCallback((id: string, patch: StylePatch) => setNodes((ns) => setStyle(ns, id, patch)), [setNodes]);
  // A box-select also picks edges with one selected end; keep only edges clicked directly or fully enclosed.
  useEffect(() => {
    const pruned = pruneEdgeSelection(nodes, edges);
    if (pruned !== edges) setEdges(pruned);
  }, [nodes, edges, setEdges]);

  const view = useMemo(() => inspectorView(nodes, edges, selectedIds), [nodes, edges, selectedIds]);
  // Video view (1.1.5): a video card large over the board.
  const [viewerId, setViewerId] = useState<string | null>(null);
  const viewerNode = viewerId ? nodes.find((n) => n.id === viewerId && n.type === "media") : undefined;

  // Properties (1.1.5): place, size and lock of one item; align, spread and lock of many.
  const propRows = useMemo(() => {
    if (selectedNodeIds.length === 1) {
      const id = selectedNodeIds[0];
      const geo = geometryOf(nodes, id);
      const n = nodes.find((x) => x.id === id);
      if (!geo || !n) return null;
      const rows = <GeometryRows geo={geo} locked={n.draggable === false} onSet={(p) => setNodes((ns) => setGeometry(ns, id, p))} onLock={(on) => setNodes((ns) => setLocked(ns, new Set([id]), on))} />;
      if (n.type !== "media" || n.data.kind === "Audio" || n.data.kind === "Link") return rows;
      return (
        <>
          {viewable(n) && <VideoRows id={id} onOpen={() => openViewer(id)} />}
          <ViewToggles flip={!!n.data.flip} gray={!!n.data.gray} onSet={(p) => setNodes((ns) => setView(ns, id, p))} />
          {rows}
        </>
      );
    }
    if (selectedNodeIds.length < 2) return null;
    const mine = nodes.filter((n) => n.selected);
    const lockedCount = mine.filter((n) => n.draggable === false).length;
    const movable = arrangeIds(nodes).length;
    return (
      <ArrangeRows
        count={movable >= 2 ? movable : 0}
        canSpread={movable >= 3}
        locked={lockedCount === 0 ? false : lockedCount === mine.length ? true : "some"}
        onAlign={(to) => setNodes((ns) => alignSelected(ns, to))}
        onSpread={(along) => setNodes((ns) => spreadSelected(ns, along))}
        onLock={(on) => setNodes((ns) => setLocked(ns, new Set(selectedNodeIds), on))}
      />
    );
  }, [nodes, selectedNodeIds, setNodes]);
  // Style rows when only arrows are selected.
  const arrowControls = useMemo(() => {
    const mine = edges.filter((e) => e.selected);
    if (mine.length === 0 || selectedNodeIds.length > 0) return null;
    const look = sharedLook(mine);
    // Offered when the selected arrows agree on every field and some other arrow looks different.
    const fields = Object.keys(look).length;
    const canGive = fields === Object.keys(arrowLook(mine[0])).length && Object.keys(sharedLook(edges)).length < fields;
    return (
      <ArrowControls
        look={look}
        onStyle={(patch) => setEdges((es) => setArrowStyle(es, (e) => !!e.selected, patch))}
        onAll={canGive ? () => setEdges((es) => setArrowStyle(es, () => true, look)) : undefined}
      />
    );
  }, [edges, selectedNodeIds, setEdges]);
  // What Claude did, for the panel: to the one selected item, or its last changes when nothing is selected.
  const claudeView = useMemo(() => {
    if (view.kind === "many") return null;
    const [id] = selectedIds;
    const mark = selectedIds.length === 1 ? (nodes.find((n) => n.id === id)?.data.claude ?? (edges.find((e) => e.id === id)?.data?.claude as ClaudeMark | undefined)) : undefined;
    const recs = view.kind === "summary" ? changes.slice(0, 5) : mark ? changes.filter((c) => c.id === mark.change) : [];
    const state = left({ nodes, edges }, recs);
    const shown = recs.map((rec, i) => ({ rec, left: state[i] ?? "no" }));
    if (view.kind === "summary") return <RecentChanges changes={shown} onUndo={undoClaude} />;
    return mark ? <ItemChange id={id} made={mark.made === true} at={mark.at} change={shown[0]} onUndo={undoClaude} /> : null;
    // `transcripts`: what is left of a change depends on the files that are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, nodes, edges, selectedIds, changes, transcripts, left, undoClaude]);

  // Screen readers hear an arrow by its ends ("Arrow: Memo → Golden Hour"), not by internal ids.
  const flowEdges = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return edges.map((e) => withEdgeLabel(e, `Arrow: ${edgeLabel(byId, e)}`));
  }, [edges, nodes]);
  const flowNodes = useMemo(() => nodes.map(withAriaLabel), [nodes]);

  // ---- video and pins ----

  // One card plays at a time; keys act on the one selected card.
  const playback = usePlayback((id) => {
    const n = latest.current.nodes.find((x) => x.id === id);
    return n?.type === "media" ? n.data.video : undefined;
  });
  const openViewer = useCallback((id: string) => {
    playback.stop();
    setViewerId(id);
  }, [playback]);
  const playbackRef = useRef(playback);
  playbackRef.current = playback;
  const { playingId, stop, seekTime } = playback;
  // Selecting another card or the canvas pauses the playing card on its frame.
  useEffect(() => {
    if (playingId && !selectedNodeIds.includes(playingId)) stop();
  }, [playingId, selectedNodeIds, stop]);

  const pins = usePins(nodes, setNodes);
  const pinsRef = useRef<PinUi>(pins);
  pinsRef.current = pins;
  useEffect(() => {
    // Leaving the board (another board, closing, quitting): what is being typed on a pin goes in first.
    const leave = () => {
      if (pinsRef.current.open) flushSync(() => pinsRef.current.commit());
      return flush();
    };
    saveRef.current = leave;
    return () => {
      if (saveRef.current === leave) saveRef.current = null;
    };
  }, [saveRef, flush]);
  /** A new pin on a card, which becomes the selection so its panel and marks follow. */
  const startPin = useCallback((id: string, spot: PinSpot) => {
    select(id);
    pinsRef.current.start(id, spot);
  }, [select]);
  // Enter, Esc, close or delete ends the pin tool and hands focus back to the card.
  const donePin = useCallback((id: string) => {
    toSelectTool();
    requestAnimationFrame(() => focusNode(id));
  }, [toSelectTool]);
  // A video pin that opens brings its frame with it.
  const openT = pins.open?.t;
  const openKey = pins.open ? `${pins.open.node}/${pins.open.pin}` : null;
  useEffect(() => {
    const o = pinsRef.current.open;
    if (o && o.pin !== null && openT !== undefined) seekTime(o.node, openT);
  }, [openKey, openT, seekTime]);
  const pinList = (v: typeof view) =>
    v.kind !== "card" || v.node.data.kind === "Audio" ? null : (
      <PinList
        pins={v.node.data.pins ?? []}
        on={pins.open?.node === v.node.id ? pins.open.pin : null}
        onOpen={(p) => {
          if (p.t !== undefined) seekTime(v.node.id, p.t);
          pins.show(v.node.id, p.id);
        }}
        onPinCard={() => pins.start(v.node.id, {})}
        onMove={(p, x, y) => pins.move(v.node.id, p.id, x, y)}
        onRemove={(p) => pins.remove(v.node.id, p.id)}
      />
    );

  // ---- the layers list ----

  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  // Kept here so closing the left panel does not forget what was selected last.
  const prevSelected = useRef<string[]>(selectedIds);
  /** Reveals these nodes in the list: opens every collapsed frame above them. */
  const reveal = useCallback((ns: BoardNode[], ids: string[]) => {
    const open = ids.flatMap((id) => ancestorIds(ns, id));
    setCollapsed((c) => (open.some((id) => c.has(id)) ? new Set([...c].filter((id) => !open.includes(id))) : c));
  }, []);
  const onSelectRow = useCallback((row: LayerRow) => {
    if (row.kind === "inbox") return;
    select(row.id);
    if (row.kind !== "edge") centreOn(row.id, 200);
  }, [select, centreOn]);
  /** Selects a card and brings it to the middle. */
  const showCard = useCallback((id: string) => {
    reveal(latest.current.nodes, [id]);
    select(id);
    jumpTo(id);
  }, [reveal, select, jumpTo]);

  // ---- files that come in ----

  // The graph shows in the board's place; the board behind it takes no keys, paste or drop.
  const [graph, setGraph] = useState(false);
  // Drop and Cmd+V add cards; a notice says what was skipped.
  const ingest = useIngest({
    fs: viewing || cover !== null || graph ? null : fs,
    board: board.name,
    canvas: canvasEl,
    setNodes,
    setEdges,
    nodes: () => latest.current.nodes,
    screenToFlowPosition,
    taken: () => new Set(mediaFiles(latest.current.nodes)),
  });
  setMediaNotice(ingest.show);
  // Inspector Size for Video/PSD cards: the original's size, never the preview's.
  useSourcePixels(fs, board.name, nodes, setNodes);
  // Frame count and fps for cards that play their original.
  useVideoInfo(fs, board.name, nodes, setNodes);
  // The board's loose files leave the Inbox once a card uses them, and are back the moment the card is deleted (or ⌘Z takes it back off).
  const boardItems = useMemo(() => unusedItems(looseFiles, nodes), [nodes, looseFiles]);
  const inbox = useInbox({
    fs,
    board: board.name,
    boardItems,
    setNodes,
    taken: () => new Set(mediaFiles(latest.current.nodes)),
    notify: ingest.show,
  });
  const rowsRef = useRef<LayerRow[]>([]);
  const rows = useMemo(() => (rowsRef.current = keepRows(rowsRef.current, buildLayerTree(nodes, edges, inbox.items.length))), [nodes, edges, inbox.items.length]);
  // While an older version is shown, the layers and the inspector are that version's.
  const oldRows = useMemo(() => buildLayerTree(hist.nodes, hist.edges, inbox.items.length), [hist.nodes, hist.edges, inbox.items.length]);
  const oldView = useMemo(() => inspectorView(hist.nodes, hist.edges, oldPicked), [hist.nodes, hist.edges, oldPicked]);
  const onOldRow = (row: LayerRow) => {
    hist.setNodes((ns) => selectOnly(ns, row.id));
    hist.setEdges((es) => selectOnly(es, row.id));
  };

  const web = useWebPanel({
    fs,
    board: board.name,
    canvasEl,
    nodes,
    latest,
    setNodes,
    setEdges,
    applyCards: (cards) => applyOutside(cards, null),
    loose: () => looseFiles.map((i) => i.file),
    away: viewing || page !== null,
    closePage: page === null ? null : notes.closePage,
    clearOfPanel,
    notice: ingest.show,
    saveMedia: mediaHost() ? (ask) => media.ask(ask) : null,
  });
  const media = useSaveMedia({ fs, board: board.name, canvasEl, latest, setNodes, setEdges, panelOpen: !!web.shown, clearOfPanel, notice: ingest.show });

  // ---- panels beside the board ----

  const [pageWidth, setPageWidth] = useState(dockWidth);
  useEffect(() => {
    const fit = () => setPageWidth(dockWidth());
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // Find by look: the panel stays while its results lead about, across boards too.
  const looking = useSyncExternalStore(lookStore.subscribe, lookStore.get);
  const lookView = fs && !viewing && page === null ? looking.view : null;
  const isLookedAt = !!lookView && !!lookCard && lookView.source.board === lookCard.board && lookView.source.file === lookCard.file;
  // The reading panel: a mode that stays; it shows while the one selected card is a video or a sound.
  const [reading, setReading] = useState(false);
  const readCard = !lookView && reading && !viewing && page === null ? soundCard : null;
  /** The card the wide panel was opened from; null when no wide panel shows. */
  const wideFor = lookView ? `look ${lookView.source.file}` : (readCard?.id ?? null);
  // The wider panel must not cover the card it was opened from.
  useEffect(() => {
    const at = readCard?.id ?? latest.current.nodes.find((n) => n.selected)?.id;
    if (!wideFor || !at) return;
    const id = requestAnimationFrame(() => clearOfReading(nodeRect(latest.current.nodes, at)));
    return () => cancelAnimationFrame(id);
    // Only the panel's opening (or its turning to another card) moves the board.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wideFor]);

  const onTranscript = () => {
    web.close();
    lookStore.close();
    setReading(lookView || web.shown ? true : !reading);
  };
  const onSimilar = () => {
    web.close();
    if (!web.shown && isLookedAt) return lookStore.close();
    setReading(false);
    lookStore.open(lookCard!);
  };
  // Another card with a picture selected: the panel turns to look from it (its colors and list are of the card before otherwise).
  useEffect(() => {
    const what = onSelected(lookView, looking.led, lookCard);
    if (what === "led") lookStore.clearLed();
    else if (what === "turn") {
      setReading(false);
      lookStore.open(lookCard!);
    }
    // Only a change of selection counts, not the panel's own state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookCard?.board, lookCard?.file]);
  // One thing at a time beside the board: a page put there closes what stood there, and the other way round.
  useEffect(() => {
    if (!beside) return;
    lookStore.giveWay();
    setReading(false);
  }, [beside]);
  useEffect(() => {
    if (beside && (looking.view || reading)) void notes.closePage();
    // Only opening one of them counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!looking.view, reading]);
  // Opening a page leaves the board's own states: an older version on view, its menu, the tool in hand.
  useEffect(() => {
    if (cover === null) return;
    hist.back();
    hist.setOpen(false);
    toSelectTool();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cover !== null]);

  /** How wide what stands on the right of the board is. */
  const rightWidth = web.shown ? webPanelWidth() : beside ? pageWidth : wideFor ? READ_W : ui.rightOpen ? RIGHT_W : 0;
  const saveFrame = useSaveFrame({ fs, board: board.name, latest, setNodes, setEdges, playback, showBoth: (a, b) => showBoth(a, b, rightWidth), notice: ingest.show });

  // ---- going to things: cards, boards, pages, ideas ----

  /** The board in sight: a page over it is put away, one beside it stays. */
  const uncover = useCallback(() => (coverRef.current === null ? Promise.resolve(true) : notes.closePage()), [notes.closePage]);
  // A found card: shown at once on this board, else after its board has opened.
  const goToFound = useCallback((toBoard: string, file: string) => {
    lookStore.goTo({ board: toBoard, file });
    if (toBoard !== board.name) onOpenBoard(toBoard);
  }, [board.name, onOpenBoard]);
  useEffect(() => {
    const go = looking.go;
    if (!go || go.board !== board.name) return;
    // The cards of a board that has just opened are measured first.
    const t = setTimeout(() => {
      lookStore.goTo(null);
      const n = latest.current.nodes.find((x) => x.type === "media" && x.data.file === go.file);
      if (!n) return;
      showCard(n.id);
      // The selection that follows was the panel's own doing; a later one is the user's.
      setTimeout(() => lookStore.clearLed(), 500);
    }, 160);
    return () => clearTimeout(t);
  }, [looking.go, board.name, showCard]);
  /** A card or a board that a page names: shown on its board, the page beside it. */
  const showRef = ({ board: name, file }: RefTarget) => {
    const there = boards.find((b) => nfc(b.id) === name)?.id;
    if (!there) return notes.setSay({ text: `There is no board “${name}”` });
    const look = file ? cards?.look(name, file) : null;
    if (look?.state === "noCard") return notes.setSay({ text: `The card is no longer on ${name}` });
    if (pageRef.current !== null) notes.setBeside(true);
    if (file) goToFound(there, look?.state === "ok" ? look.card.file : file);
    else if (there !== board.name) onOpenBoard(there);
  };
  const showRefNow = useRef(showRef);
  showRefNow.current = showRef;

  const showIdeas = () => {
    if (!ui.leftOpen) dispatch({ type: "toggleLeft" });
    notes.setTab("ideas");
  };
  const [ideaShown, setIdeaShown] = useState<{ idea: IdeaKey; n: number } | null>(null);
  /** Leads to a joined thing: a page beside the board, a card on its board, an idea in its list. */
  const goTo = (to: Thing) => {
    if (to.kind === "idea") {
      showIdeas();
      setIdeaShown((was) => ({ idea: to.idea, n: (was?.n ?? 0) + 1 }));
      return;
    }
    setGraph(false);
    if (to.kind === "page") return void (coverRef.current === null ? notes.openBeside(to.path) : notes.openPage(to.path));
    showRef({ board: nfc(to.board), file: to.kind === "card" ? to.file : null });
  };
  /** The left panel leads back from a page to the board behind it. */
  const leaveTo = useCallback((id: string) => {
    void uncover().then((left) => {
      if (left && id !== board.name) onOpenBoard(id);
    });
  }, [uncover, board.name, onOpenBoard]);

  // ---- the graph ----

  // The page that was open when the graph came: closing the graph brings it back where it was.
  const behindGraph = useRef<{ path: string; beside: boolean } | null>(null);
  const graphStart = useRef<Thing | null>(null);
  const openGraph = async () => {
    const was = page === null ? null : { path: page, beside };
    if (was && !(await notes.closePage())) return;
    await Promise.resolve(saveRef.current?.()).catch(() => {});
    behindGraph.current = was;
    if (was) graphStart.current = { kind: "page", path: was.path };
    else if (oneMedia) graphStart.current = { kind: "card", board: board.name, file: oneMedia.data.file };
    else graphStart.current = latest.current.nodes.length > 0 ? { kind: "board", board: board.name } : null;
    setGraph(true);
  };
  const closeGraph = () => {
    setGraph(false);
    const was = behindGraph.current;
    behindGraph.current = null;
    if (was && notes.wiki.index?.pages.has(was.path)) void (was.beside ? notes.openBeside(was.path) : notes.openPage(was.path));
    focusSoon(canvasEl.current);
  };
  const openFromGraph = (n: GraphNode) => {
    // An idea is shown in its list; the graph stays.
    if (n.kind === "idea") return goTo({ kind: "idea", idea: n.idea! });
    setGraph(false);
    if (n.kind === "page") return void notes.openPage(n.page!);
    if (n.kind === "card") return goToFound(n.board!, n.file!);
    if (n.board !== board.name) onOpenBoard(n.board!);
  };
  useEffect(() => {
    if (page !== null || viewing) setGraph(false);
  }, [page, viewing]);

  // ---- search ----

  const [searching, setSearching] = useState(false);
  const { said, looks, askLooks } = useSearchExtras({ fs, board: board.name, latest, transcripts, searching, flush });
  const onSearchPick = (hit: SearchHit) => {
    // An idea is shown in its list, beside whatever is open.
    if (hit.kind === "idea") return goTo({ kind: "idea", idea: hit.idea });
    hist.back();
    // What was found is on the board or a page: the graph gets out of the way.
    setGraph(false);
    if (hit.kind === "page") return void notes.openPage(hit.id);
    if (hit.kind === "away") return goTo({ kind: "card", board: hit.board, file: hit.file });
    if (hit.kind === "board") return leaveTo(hit.id);
    void uncover().then((left) => {
      if (!left) return;
      showCard(hit.id);
      // Found in what is said: its transcript opens and the card goes to that line.
      if (hit.kind === "card" && hit.at !== undefined) {
        web.close();
        setReading(true);
        seekTime(hit.id, hit.at);
      }
      // Keyboard focus follows the jump, so arrows and Delete act on the card that was found.
      requestAnimationFrame(() => focusNode(hit.id));
    });
  };

  // ---- open pages of every board ----

  const [elsewhere, setElsewhere] = useState<RefChoice[]>([]);
  useEffect(() => {
    if (!cards || !liveHost()) return;
    let live = true;
    void cards.all().then((c) => live && setElsewhere(c), (e: unknown) => console.error("could not read the other boards", e));
    const stop = cards.on(() => setElsewhere(cards.known()));
    return () => {
      live = false;
      stop();
    };
  }, [cards]);
  const pagesNow = useLive((s) => s.pages);
  const opened = useMemo(() => (viewing ? [] : openPages(board.name, nodes, elsewhere, pagesNow)), [viewing, board.name, nodes, elsewhere, pagesNow]);
  // ---- logins from Chrome ----

  const [logins, setLogins] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const listening = listen("menu-chrome", () => setLogins(true));
    return () => void listening.then((stop) => stop());
  }, []);
  const links = useMemo(() => (logins ? [...nodes.flatMap((n) => (n.type === "media" && n.data.source ? [n.data.source] : [])), ...elsewhere.flatMap((c) => c.card.source ?? [])] : []), [logins, nodes, elsewhere]);
  /** The pages of `sites` that are open load again, signed in. A page asleep does so when it wakes. */
  const reloadSites = (sites: string[]) => {
    const there = (url: string | undefined) => !!url && sites.some((s) => onSite(url, s));
    const { awake, pages } = liveStore.get();
    for (const id of awake) if (there(pages[id]?.url)) liveHost()?.tell({ t: "go", id, action: "reload" });
    const panel = web.shown ? webHost() : null;
    void panel?.state().then((s) => (there(s?.url) ? panel.go("reload") : undefined)).catch((e: unknown) => console.error("could not reload the panel", e));
  };
  const pickOpen = (p: OpenPage) => onSearchPick(searchOpen("", [p])[0]);

  // ---- pages of the wiki ----

  // A new page goes where the open one is, unless the user picks another folder.
  const makePage = useCallback((name: string) => notes.ask({ what: "new", name, folder: pageRef.current?.startsWith("wiki/") ? pageRef.current.split("/").slice(1, -1).join("/") : undefined }), [notes.ask]);
  const renamePage = useCallback((path: string) => notes.ask({ what: "rename", path }), [notes.ask]);
  const movePage = useCallback((path: string) => notes.ask({ what: "rename", path, move: true }), [notes.ask]);
  const deletePage = useCallback((path: string) => notes.ask({ what: "delete", path }), [notes.ask]);
  const openPage = useCallback((path: string) => void notes.openPage(path), [notes.openPage]);
  const openBeside = useCallback((path: string) => void notes.openBeside(path), [notes.openBeside]);
  const pagesOf = useMemo(() => ({ index: notes.wiki.index, open: openBeside }), [notes.wiki.index, openBeside]);
  // Links on a page: a page of the wiki, a card or board, or an address for the browser.
  const follow = useMemo(
    () => ({
      wiki(target: string, part?: string) {
        const to = notes.wiki.index?.resolve(target);
        if (!to) return makePage(target);
        if (part) jumpToPart(to, { part });
        void notes.openPage(to);
      },
      url(url: string) {
        const at = parseRefUrl(url);
        if (at) showRefNow.current(at);
        else openInBrowser(url);
      },
    }),
    [notes.wiki.index, notes.openPage, makePage],
  );
  const pageActions = usePageActions(notes, pageRef);
  const pageHist = usePageHistory(notes, cover);
  const restorePage = useRef<((text: string) => void) | null>(null);
  const closePageHistory = useHistoryClose(pageHist, ".pop-menu, .search, .dialog");
  const oldPage = useMemo(() => pageHist.viewing && { text: pageHist.viewing.text, when: versionWhen(pageHist.viewing.version.at) }, [pageHist.viewing]);
  const onRestorePage = () => {
    const v = pageHist.viewing;
    if (!v) return;
    // The older version goes first: the page under it takes no focus while it is covered.
    flushSync(() => {
      pageHist.back();
      pageHist.setOpen(false);
    });
    restorePage.current?.(v.text);
    notes.setSay({ text: `Restored the version of ${versionWhen(v.version.at)}. ⌘Z takes it back` });
  };

  /** The board, or one frame of it, as a new page beside it. */
  const writeUpPage = (frame?: string) => {
    const of = frame ? latest.current.nodes.find((n) => n.id === frame) : undefined;
    const name = pageNameFrom((of?.type === "frame" && of.data.title.trim()) || board.name);
    notes.ask({ what: "new", name, beside: true, first: { body: writeUp(board.name, latest.current.nodes, frame), sources: boardLink(board.name) } });
  };
  // Things of the board put on a page: on the one beside it, else on the one picked.
  const [adding, setAdding] = useState<string[] | null>(null);
  const addToPage = useCallback((ids: readonly string[]) => {
    const pieces = piecesOf(board.name, latest.current.nodes.filter((n) => ids.includes(n.id)));
    if (pieces.length === 0) return;
    const at = notes.beside ? pageRef.current : null;
    if (at && notes.wiki.index?.pages.get(at)?.access === "edit") putOn(at, pieces);
    else setAdding(pieces);
  }, [board.name, notes.beside, notes.wiki.index]);

  // ---- ideas and connections ----

  const ideas = useIdeas(notes);
  const openIdeas = useMemo(() => (ideas?.list ?? []).filter((i) => !i.done), [ideas?.list]);
  const [ideaAsked, setIdeaAsked] = useState(0);
  const askIdea = () => {
    showIdeas();
    setIdeaAsked((n) => n + 1);
  };
  const connect = useConnect(notes, ideas);
  const arrows = useArrows(fs ?? null, notes.setSay);
  // What the picker joins something to; open while set.
  const [joining, setJoining] = useState<{ from: Thing; and?: Thing } | null>(null);
  const joinFrom = useCallback((from: Thing) => setJoining({ from }), []);
  /** Joins two things that were brought together, in whichever way they can be. */
  const bond = (a: Thing, b: Thing) => {
    const how = bondOf(a, b, notes.wiki.index);
    if (typeof how !== "string") notes.setSay({ text: how.no });
    else if (how === "text") void connect?.join(a, b);
    else if (how === "through") setJoining({ from: a, and: b });
    else if (a.kind === "card" && b.kind === "card") void arrows.draw(a.board, a.file, b.file);
  };
  const thingOf = useCallback((end: End): Thing | null => {
    if (end.kind !== "page") return end;
    const path = notes.wiki.index?.resolve(end.name);
    return path ? { kind: "page", path } : null;
  }, [notes.wiki.index]);
  /** A page made from an idea keeps what the idea is about, and the idea leads to it. */
  const ideaPage = (idea: Idea) => {
    const { words, about } = splitIdea(idea.text);
    const said = plain(words || idea.text);
    const name = pageNameFrom(said);
    const body = [name === said ? "" : words, about.length > 0 ? `Related: ${about.map((l) => endText(l.end)).join(", ")}` : ""].filter(Boolean).join("\n\n");
    notes.ask({ what: "new", name, beside: true, first: { body }, then: (path) => connect?.join({ kind: "idea", idea }, { kind: "page", path }, true) });
  };
  /** What the right panel lists the connections of: the one card, or the board when nothing is selected. */
  const shownThing: Extract<Thing, { kind: "board" | "card" }> | null =
    oneMedia ? { kind: "card", board: board.name, file: oneMedia.data.file } : picked.length === 0 ? { kind: "board", board: board.name } : null;
  const connections = notes.wiki.index && shownThing && (
    <Connections of={shownThing} wiki={notes.wiki.index} ideas={ideas?.list ?? []} connect={connect} onGo={goTo} onConnect={joinFrom} />
  );

  // ---- what the pointer does on the canvas ----

  const { addComment, commentOnSelection, addMemo, addWrittenMemo, addPageCard, frameSelection, duplicate } = useAddItems({ canvasEl, latest, setNodes, setEdges, keepNewInView });
  /** A page or an idea from its list, put on the board once the board is in sight. */
  const placePage = useCallback((path: string, at?: XYPosition) => {
    void uncover().then((left) => left && !viewingRef.current && addPageCard(path, at));
  }, [uncover, addPageCard]);
  const placeIdea = (text: string) => void uncover().then((left) => left && !viewingRef.current && addWrittenMemo(text));
  // One arrow a time (the other tools too go back to Select after one thing): L again for the next.
  const { onConnect, onConnectEnd } = useConnectArrows(nodes, setEdges, toSelectTool);
  const drag = useCardDrag({ nodes, latest, setNodes, reveal, onPage: addToPage });
  // The outline the Shape tool draws; picked over the toolbar, kept for the session.
  const [shapeForm, setShapeForm] = useState<ShapeForm>("rect");
  const draw = useDrawTools({ tool: ui.tool, dispatch, latest, setNodes, setEdges, keepNewInView, form: shapeForm });
  // Picking the Frame tool with two or more items selected wraps them, instead of waiting for a drawn frame.
  useEffect(() => {
    if (ui.tool !== "frame") return;
    if (latest.current.nodes.filter((n) => n.selected && n.type !== "comment").length < 2) return;
    frameSelection();
    toSelectTool();
  }, [ui.tool, frameSelection, toSelectTool]);

  /** A click with a tool that places something there, on the canvas or on a card. Shape is placed on pointer up (click or drag), so its drag can set the size. */
  const placeAt = (e: React.MouseEvent, onNodeId: string | null) => {
    const at = { x: e.clientX, y: e.clientY };
    if (ui.tool === "comment") addComment(at, onNodeId);
    else if (ui.tool === "memo") addMemo(at);
    else if (ui.tool === "text") addMemo(at, "text");
    else return;
    toSelectTool();
  };
  const onNodeClick = (e: React.MouseEvent, node: BoardNode) => {
    if (ui.tool === "pin") {
      const spot = spotAt(e, node, playback);
      if (spot) startPin(node.id, spot);
      return;
    }
    // Memo and Text place on a card too, like Shape and Comment (FigJam drops a sticky anywhere); a comment on a comment is ignored.
    if (ui.tool === "comment" || ui.tool === "memo" || ui.tool === "text") {
      if (ui.tool !== "comment" || node.type !== "comment") placeAt(e, node.id);
      return;
    }
    // A plain click (no drag) on one item of a multi-selection narrows the selection to it (Figma, Finder).
    const { nodes: ns, edges: es } = latest.current;
    if (!e.shiftKey && !e.metaKey && !e.ctrlKey && node.selected && [...ns, ...es].filter((x) => x.selected).length > 1) select(node.id);
    // Clicking a card reveals it in the layers list, even when it was already selected.
    reveal(ns, [node.id]);
  };

  // Right-click on an item: it becomes the selection (unless already part of it) and gets the bar's actions as a menu.
  const [ctxAt, setCtxAt] = useState<DOMRect | null>(null);
  const closeCtx = useCallback(() => setCtxAt(null), []);
  const openMenuAt = (e: React.MouseEvent) => {
    e.preventDefault();
    setCtxAt(new DOMRect(e.clientX, e.clientY, 0, 0));
  };
  /** A right-click on the empty board: what can be done with the board itself, at that place. */
  const [paneAt, setPaneAt] = useState<DOMRect | null>(null);
  const closePane = useCallback(() => setPaneAt(null), []);
  const onPaneContextMenu = (e: MouseEvent | React.MouseEvent) => {
    e.preventDefault();
    if (viewing) return;
    select(null);
    setPaneAt(new DOMRect(e.clientX, e.clientY, 0, 0));
  };
  const onNodeContextMenu = (e: React.MouseEvent, node: BoardNode) => {
    if (!node.selected) select(node.id);
    openMenuAt(e);
  };
  const onEdgeContextMenu = (e: React.MouseEvent, edge: Edge) => {
    select(edge.id);
    openMenuAt(e);
  };

  // ---- the selection's actions ----

  const zoomToSelection = () => {
    const ids = latest.current.nodes.filter((n) => n.selected).map((n) => ({ id: n.id }));
    if (ids.length) void fitView({ nodes: ids, duration: motion(260), padding: chromePadding(48), maxZoom: 2 });
  };
  const copySelection = () => void copyText(boardMarkdown(board.name, latest.current.nodes.filter((n) => n.selected), latest.current.edges));
  const onComment = one && one.type !== "comment" ? commentOnSelection : undefined;
  const deleteItem: MenuItem = { label: "Delete", danger: true, hint: "⌫", onSelect: () => void deleteSelection() };
  const moreItems = (): MenuItem[] => {
    const items: MenuItem[] = [];
    if (one?.type === "frame") items.push({ label: "Rename frame", hint: "↵", onSelect: () => askItem(RENAME_FRAME, one.id) });
    if (one?.type === "memo") items.push({ label: "Edit text", hint: "↵", onSelect: () => askItem(EDIT_TEXT, one.id) });
    if (one?.type === "comment" && one.data.author !== CLAUDE) items.push({ label: "Edit text", onSelect: () => askItem(EDIT_TEXT, one.id) });
    if (one?.type === "page") items.push({ label: "Open page", hint: "↵", onSelect: () => openBeside(one.data.page) });
    if (soundCard && selectedVideo && stillHost()) items.push({ label: "Save frame", onSelect: () => saveFrame(soundCard.id) });
    if (picked.some(canDuplicate)) items.push({ label: "Duplicate", hint: "⌘D", onSelect: duplicate });
    if (notes.wiki.index) {
      if (one?.type === "frame") items.push({ label: "Write up as page…", onSelect: () => writeUpPage(one.id) });
      if (piecesOf(board.name, picked).length > 0) items.push({ label: beside ? "Add to the open page" : "Add to page…", onSelect: () => addToPage(selectedNodeIds) });
    }
    return [
      ...items,
      { label: "Frame selection", hint: "⌥⌘G", onSelect: frameSelection },
      ...(tidyIds(nodes).length > 0 ? [{ label: "Tidy up", onSelect: () => setNodes(tidyUp) }] : []),
      { label: "Zoom to selection", hint: "⇧2", onSelect: zoomToSelection },
      { label: "Copy as Markdown", onSelect: copySelection },
      "sep",
      deleteItem,
    ];
  };
  const paneItems = (at: DOMRect): MenuItem[] => [
    { label: "Paste", hint: "⌘V", disabled: !fs, onSelect: () => ingest.paste(screenToFlowPosition({ x: at.x, y: at.y })) },
    { label: "Select all", hint: "⌘A", disabled: nodes.length === 0, onSelect: () => {
      setNodes((ns) => ns.map((n) => (n.selected || n.hidden ? n : { ...n, selected: true })));
      onFrames(focusSelectedNode);
    } },
    { label: "Zoom to fit", hint: "⇧1", disabled: nodes.length === 0, onSelect: () => void fitView({ duration: motion(220), padding: chromePadding(), maxZoom: 1 }) },
  ];
  // Show in Finder and Export as… for a card's own file (1.1.5); in the app only.
  const [exportAt, setExportAt] = useState<{ at: DOMRect; id: string } | null>(null);
  const fileItems = (): MenuItem[] => {
    const n = oneMedia;
    if (!n || n.data.missing || n.data.copying) return [];
    const native = isTauri();
    const formats = exportFormats(n.data);
    return [
      { label: "Show in Finder", disabled: !native, onSelect: () => void showInFinder(board.name, n.data.file).catch(() => ingest.show("Couldn't open Finder")) },
      ...(formats.length ? [{ label: "Export as…", disabled: !native, onSelect: () => ctxAt && setExportAt({ at: ctxAt, id: n.id }) }] : []),
      "sep" as const,
    ];
  };
  const exportItems = (id: string): MenuItem[] => {
    const n = latest.current.nodes.find((x) => x.id === id);
    if (n?.type !== "media") return [];
    return exportFormats(n.data).map((f) => ({
      label: f.label,
      onSelect: () =>
        void exportCard(board.name, n.data, f.ext).then(
          (to) => to && ingest.show(`Exported ${to.split("/").pop()}`),
          (e: unknown) => ingest.show(exportProblem(e)),
        ),
    }));
  };
  const contextItems = (): MenuItem[] => [
    ...fileItems(),
    ...pageItems(),
    ...(selectedSource && !livePage ? [{ label: "Open source link", onSelect: () => openInBrowser(selectedSource) }] : []),
    ...(selectedPage ? [{ label: "Save media…", onSelect: () => media.askFromCard(selectedPage) }] : []),
    ...(onComment ? [{ label: "Comment", onSelect: onComment }] : []),
    "sep",
    ...moreItems(),
  ];

  // ---- the color of the board, living pages ----

  const [color, setColor] = useBoardColor(fs, board.name, ingest.show);

  const [fullPage, setFullPage] = useState<string | null>(null);
  useEffect(() => {
    if (fullPage && fullPage !== livePage) setFullPage(null);
  }, [fullPage, livePage]);
  /** The panel opens the page a living card shows; with nothing followed in it, that is the card's own. */
  const panelOf = useRef((_id: string) => {});
  panelOf.current = (id) => {
    const n = latest.current.nodes.find((x) => x.id === id);
    if (n?.type !== "media") return;
    const at = liveStore.get().pages[keyOf(board.name, id, n.data)];
    const own = !!n.data.source && !!at && samePage(at.url, n.data.source);
    web.open(id, "page", at?.canBack && !own ? at.url : undefined);
  };
  const liveActions = useMemo<LiveActions>(() => ({
    board: board.name,
    menu(id, at) {
      select(id);
      setCtxAt(at);
    },
    full(id) {
      if (id) select(id);
      setFullPage(id);
    },
    panel: (id) => panelOf.current(id),
  }), [board.name, select]);
  const takenNames = () => new Set([...mediaFiles(latest.current.nodes), ...looseFiles.map((i) => i.file)]);
  const linkOut: React.ComponentProps<typeof LivePages>["onLink"] = (from, url, at, size) => {
    const r = pageFromLink(latest.current.nodes, latest.current.edges, from, url, at, size, takenNames());
    if (!r) return;
    setNodes(r.nodes);
    setEdges(r.edges);
  };
  const pageLoaded = (id: string, title: string) => {
    const n = latest.current.nodes.find((x) => x.id === id);
    if (n?.type !== "media" || !fs || !isLivePage(n.data)) return;
    const { file } = n.data;
    applyOutside(onCard(file, (d) => withTitle(d, title)), null);
    if (n.data.src) return;
    liveHost()!.picture(keyOf(board.name, id, n.data), board.name, file).then(
      () => applyOutside(onCard(file, (d) => (d.src ? d : { ...d, src: `${fs.fileUrl(`${board.name}/.thumbs/${file}.png`)}?v=${Date.now()}` })), null),
      (e: unknown) => console.error("could not picture the page", e),
    );
  };
  const livePageTo = (next: BoardNode[], id: string, size: { w: number; h: number }) => {
    setNodes(next);
    // As the card was measured before: this is its new size.
    const at = { ...nodeRect(next, id), ...size };
    showBoth(at, at, rightWidth);
  };
  const liveSwitch = oneMedia && canLive(oneMedia.data) && liveHost()
    ? {
        on: !!livePage,
        set: (on: boolean) => setNodes((ns) => setLive(ns, oneMedia.id, on ? pageSize(oneMedia.data.source!) : null)),
        size: (s: ScreenName) => livePageTo(sizeLive(latest.current.nodes, oneMedia.id, SCREENS[s]), oneMedia.id, SCREENS[s]),
        ...(videoOf(oneMedia.data.source!) ? {
          video: {
            whole: !!oneMedia.data.whole,
            set: (whole: boolean) => {
              if (whole === !!oneMedia.data.whole) return;
              const size = pageSize(oneMedia.data.source!, whole);
              livePageTo(setWhole(latest.current.nodes, oneMedia.id, whole, size), oneMedia.id, size);
            },
          },
        } : {}),
      }
    : undefined;
  /** What only a web page's card can do, living or not. */
  const pageItems = (): MenuItem[] => {
    if (!oneMedia || !canLive(oneMedia.data) || !liveHost()) return [];
    const { id, data } = oneMedia;
    if (!livePage) return [{ label: "Open on the board", onSelect: () => setNodes((ns) => setLive(ns, id, pageSize(data.source!))) }];
    const page = liveStore.get().pages[keyOf(board.name, id, data)];
    // A player's own address is no use elsewhere.
    const at = (page && (!shownOf(data).video || page.canBack) && page.url) || data.source!;
    return [
      { label: "Fill the window", onSelect: () => setFullPage(id) },
      { label: "Reload", onSelect: () => liveHost()?.tell({ t: "go", id: keyOf(board.name, id, data), action: "reload" }) },
      { label: "Copy link", onSelect: () => void copyText(at) },
      { label: "Open in browser", onSelect: () => openInBrowser(at) },
      { label: "Open in the side panel", onSelect: () => panelOf.current(id) },
      { label: "Show as a picture", onSelect: () => setNodes((ns) => setLive(ns, id, null)) },
      ...(chromeHost() ? [{ label: "Import logins from Chrome…", onSelect: () => setLogins(true) }] : []),
      "sep",
    ];
  };

  const [keysShown, setKeysShown] = useState(false);
  const closeKeys = useCallback(() => setKeysShown(false), []);
  useBoardKeys({
    canvasEl,
    latest,
    setNodes,
    setEdges,
    dispatch,
    tool: ui.tool,
    viewing,
    covered: cover !== null || graph,
    selectedVideo,
    playback,
    onStep: steps.step,
    onDelete: deleteSelection,
    onDuplicate: duplicate,
    onFrameSelection: frameSelection,
    onMenu: setCtxAt,
    onPinCard: (id) => pins.start(id, {}),
    onOpenPage: openBeside,
    onSearch: () => setSearching(true),
    onIdea: askIdea,
    onShortcuts: () => setKeysShown(true),
  });

  // ---- opening the board ----

  // Opening a board (new, switched, Back/Forward) puts keyboard focus on its canvas unless something else holds it.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (focusIsFree()) canvasEl.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [board]);
  // First view: where the board was left, else its cards fitted into the canvas, at most 100%.
  const onInit = () => {
    const el = canvasEl.current;
    if (!el) return;
    const before = VIEWPORTS.get(board.name);
    if (before) return void setViewport(before);
    const rects = board.nodes.map((n) => nodeRect(board.nodes, n.id));
    // The open panels cover the canvas edges: fit into what is left between them.
    const insets = { ...FIT_INSETS, left: FIT_INSETS.left + (ui.leftOpen ? LEFT_W : 0), right: FIT_INSETS.right + (beside ? pageWidth : ui.rightOpen ? RIGHT_W : 0) };
    void setViewport(fitViewport(rects, { w: el.clientWidth, h: el.clientHeight }, insets));
  };
  // The Inbox in the left panel (1.1.5): place into the middle of what shows, place all, Finder, Trash.
  const [trashedInbox, setTrashedInbox] = useState<Set<string>>(() => new Set());
  const [trashAllAsk, setTrashAllAsk] = useState(false);
  const inboxItems = useMemo(() => inbox.items.filter((i) => !trashedInbox.has(`${i.from}:${i.file}`)), [inbox.items, trashedInbox]);
  const placeInView = (item: InboxItem) => {
    const el = canvasEl.current;
    if (!el) return Promise.resolve();
    const r = el.getBoundingClientRect();
    const { left: pl, right: pr } = coveredSides(el.parentElement ?? el);
    return onTake(item, screenToFlowPosition({ x: r.left + pl + (r.width - pl - pr) / 2, y: r.top + r.height / 2 }), true);
  };
  const trashOne = async (item: InboxItem) => {
    await trashInbox(item, board.name);
    setTrashedInbox((s) => new Set(s).add(`${item.from}:${item.file}`));
  };
  const inboxActions: InboxActions = {
    items: inboxItems,
    native: isTauri(),
    onPlace: (it) => void placeInView(it),
    onPlaceAll: () =>
      void (async () => {
        const all = [...inboxItems];
        for (const it of all) await placeInView(it);
        ingest.show(`Placed ${all.length} ${all.length === 1 ? "card" : "cards"}`);
      })(),
    onReveal: (it) => void revealInbox(board.name, it).catch(() => ingest.show("Couldn't open Finder")),
    onTrash: (it) => void trashOne(it).then(() => ingest.show(`Moved ${it.name} to the Trash`), () => ingest.show(`Couldn't move ${it.name} to the Trash`)),
    onTrashAll: () => setTrashAllAsk(true),
  };
  const onTake: React.ComponentProps<typeof InboxCard>["onTake"] = (item, at, free) =>
    inbox.take(item, at, free).then(() => {
      // Once now and once after the picture has loaded and given the card its real size.
      keepNewInView();
      setTimeout(keepNewInView, 450);
      // A click or key press hands focus to the new card, so the next key acts on it.
      if (free === true) onFrames(() => !!document.querySelector(".react-flow__node.selected") && focusSelectedNode(), 30);
    });

  const canvasClass = viewing ? "canvas is-old" : ui.tool === "hand" ? "canvas is-hand" : ui.tool === "select" ? "canvas" : "canvas is-crosshair";
  const bodyClass = ["body", ui.leftOpen && "l-open", (ui.rightOpen || wideFor) && "r-open", wideFor && "reading", web.shown && "web-open", beside && "page-beside"].filter(Boolean).join(" ");
  const bodyStyle = web.shown ? ({ "--web-w": `${web.width}px` } as CSSProperties) : beside ? ({ "--page-w": `${pageWidth}px` } as CSSProperties) : undefined;
  const rightShown = ui.rightOpen || !!wideFor;

  const historyMenu = (anchor: HTMLButtonElement) =>
    cover !== null ? (
      <HistoryMenu
        of="page"
        left={pageHist.left}
        anchor={anchor}
        state={pageHist.state}
        versions={pageHist.versions}
        viewing={pageHist.viewing}
        busy={notes.wiki.index?.pages.get(cover)?.access !== "edit"}
        startFailed={false}
        selected={null}
        onShow={pageHist.show}
        onNow={pageHist.back}
        onStart={() => {}}
        onRestore={onRestorePage}
        onClose={closePageHistory}
      />
    ) : (
      <HistoryMenu
        anchor={anchor}
        state={hist.state}
        versions={hist.versions}
        viewing={hist.viewing}
        busy={hist.busy}
        startFailed={hist.startFailed}
        selected={oldItem}
        onShow={(v) => void hist.show(v)}
        onNow={hist.back}
        onStart={() => void hist.start()}
        onRestore={(item) => void hist.restore(item)}
        onClose={closeHistory}
      />
    );

  const ideasPanel = (
    <IdeasPanel
      ideas={ideas}
      asked={ideaAsked}
      onPlace={viewing ? null : placeIdea}
      onMakePage={ideaPage}
      onOpenPage={openBeside}
      connect={connect}
      onGo={goTo}
      onConnect={joinFrom}
      thingOf={thingOf}
      shown={ideaShown}
    />
  );
  const pageTree = (
    <PageTree
      wiki={notes.wiki}
      openPath={page}
      toggled={notes.toggled}
      onToggle={notes.toggle}
      onOpenPage={openPage}
      onRename={renamePage}
      onMove={movePage}
      onDelete={deletePage}
      onBeside={openBeside}
      onPlace={placePage}
    />
  );
  const onLayerRow = (row: LayerRow) => {
    if (viewing) return onOldRow(row);
    if (cover !== null) return void notes.closePage().then((left) => left && onSelectRow(row));
    setGraph(false);
    onSelectRow(row);
  };
  const onListedBoard = (id: string) => {
    if (cover !== null) return leaveTo(id);
    setGraph(false);
    if (id !== board.name) onOpenBoard(id);
  };

  const rightPanel = () => {
    const closeAndRefocus = (close: () => void) => () => {
      close();
      requestAnimationFrame(() => focusSelectedNode());
    };
    if (cover !== null) {
      return (
        <PagePanel
          wiki={notes.wiki}
          path={cover}
          onOpenPage={openPage}
          onCreate={makePage}
          boards={fs}
          onOpenBoard={leaveTo}
          changes={pageActions.changes.all}
          onUndo={(c) => void pageActions.undoClaude(c)}
          onLink={(from) => void pageActions.linkHere(from)}
          ideas={ideas?.list ?? []}
          connect={connect}
          onGo={goTo}
          onConnect={joinFrom}
        />
      );
    }
    if (lookView) return <LookPanel view={lookView} board={board.name} boards={boards} fs={fs!} onGo={goToFound} onClose={closeAndRefocus(lookStore.close)} />;
    if (readCard) {
      return (
        <TranscriptPanel
          key={readCard.id}
          board={board.name}
          card={readCard}
          fs={fs}
          names={transcripts}
          playback={playback}
          onClose={closeAndRefocus(() => setReading(false))}
        />
      );
    }
    if (viewing) return <RightPanel view={oldView} onStyle={onStyle} claude={null} pages={null} pins={pinList(oldView)} />;
    return <RightPanel view={view} onStyle={onStyle} arrows={arrowControls} props={propRows} claude={claudeView} pages={connections} color={fs ? { is: color, set: setColor } : undefined} live={liveSwitch} pins={pinList(view)} onNotice={ingest.show} />;
  };

  const barIds = ctxAt || livePage || (ui.tool !== "select" && ui.tool !== "hand") || picked.some((n) => n.dragging) ? NO_IDS : selectedNodeIds;

  return (
    <PagesContext.Provider value={pagesOf}>
    <div className="win">
      <TooltipLayer />
      <Titlebar
        boardName={board.name}
        notSaved={saveFailed || notSaved || notes.failed}
        leftOpen={ui.leftOpen}
        rightOpen={ui.rightOpen || beside}
        onToggleLeft={() => dispatch({ type: "toggleLeft" })}
        onToggleRight={() => (beside ? void notes.closePage() : lookView ? lookStore.close() : readCard ? setReading(false) : dispatch({ type: "toggleRight" }))}
        boards={boards}
        canBack={canBack}
        canForward={canForward}
        onBack={onBack}
        onForward={onForward}
        onNewBoard={onNewBoard}
        onOpenBoard={onOpenBoard}
        onRenameBoard={onRenameBoard}
        boardMarkdown={() => boardMarkdown(board.name, latest.current.nodes, latest.current.edges)}
        onWriteUp={notes.wiki.index ? () => writeUpPage() : null}
        page={cover === null ? null : openPageName(cover)}
        onBeside={cover === null ? null : () => notes.setBeside(true)}
        onRenamePage={cover?.startsWith("wiki/") ? () => renamePage(cover) : null}
        historyOpen={cover === null ? hist.open : pageHist.open}
        onHistory={() => (cover === null ? hist.setOpen((o) => !o) : pageHist.setOpen((o) => !o))}
        historyMenu={historyMenu}
      />
      {media.asked && mediaHost() && (
        <SaveMedia key={media.asked.url} host={mediaHost()!} url={media.asked.url} pageTitle={media.asked.title} picture={media.asked.picture} onSave={media.start} onClose={media.cancel} />
      )}
      {web.shown && (
        <WebPanel
          key={`${web.shown.id} ${web.shown.url}`}
          host={webHost()!}
          url={web.shown.url}
          moved={web.shown.moved}
          tab={web.shown.tab}
          asked={web.shown.asked}
          width={web.width}
          text={web.text}
          actions={web.actions(web.shown)}
          onPage={web.onPage(web.shown)}
          onClose={web.close}
          onLogins={chromeHost() ? () => setLogins(true) : undefined}
        />
      )}
      {logins && chromeHost() && <ChromeLogins host={chromeHost()!} links={links} onCopied={reloadSites} onClose={() => setLogins(false)} />}
      {adding && notes.wiki.index && (
        <PagePicker
          wiki={notes.wiki}
          onPick={(path) => { putOn(path, adding); void notes.openBeside(path); }}
          onNew={(name) => notes.ask({ what: "new", name, pieces: adding, beside: true })}
          onClose={() => setAdding(null)}
        />
      )}
      {joining && notes.wiki.index && ideas && connect && (
        <ConnectPicker
          key={joining.and ? "two" : "one"}
          from={joining.from}
          and={joining.and}
          onBond={(to) => bond(joining.from, to)}
          wiki={notes.wiki}
          ideas={ideas}
          boards={boards}
          cards={cards}
          connect={connect}
          onClose={() => setJoining(null)}
        />
      )}
      {searching && (
        <SearchDialog
          nodes={nodes}
          boards={boards}
          openBoard={board.name}
          wiki={notes.wiki.index}
          onPage={cover !== null}
          onPick={onSearchPick}
          onClose={() => setSearching(false)}
          said={said}
          looks={looks}
          onColor={askLooks}
          ideas={ideas?.list}
          cards={cards}
          open={opened}
        />
      )}
      {keysShown && <ShortcutsDialog onClose={closeKeys} />}
      <div className={bodyClass} style={bodyStyle}>
        {mediaQueue() && <Downloads queue={mediaQueue()!} />}
        <main ref={canvasEl} className={isLight(color) ? `${canvasClass} is-light` : canvasClass} style={color === CANVAS ? undefined : ({ "--board": color, "--grid": isLight(color) ? "rgba(0, 0, 0, .2)" : "rgba(255, 255, 255, .2)" } as CSSProperties)} data-tool={ui.tool} inert={cover !== null || graph} tabIndex={-1} {...draw.handlers}>
          <EdgeDefs />
          <ToolContext.Provider value={ui.tool}>
          <DropContext.Provider value={drag.dropId}>
          <PlaybackContext.Provider value={playback}>
          <SeenContext.Provider value={read}>
          <PinContext.Provider value={pins}>
          <StillContext.Provider value={stillHost() && !viewing ? saveFrame : null}>
          <SavedContext.Provider value={web.saved}>
          <LiveContext.Provider value={liveActions}>
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onInit={onInit}
            onMoveStart={moving.start}
            onMoveEnd={(_, v) => {
              moving.end();
              VIEWPORTS.set(board.name, v);
            }}
            onSelectionStart={clearTextSelection}
            onSelectionEnd={clearTextSelection}
            minZoom={ZOOM_MIN}
            maxZoom={ZOOM_MAX}
            zoomOnPinch
            selectionMode={SelectionMode.Full}
            elevateNodesOnSelect={false}
            zoomOnDoubleClick={false}
            deleteKeyCode={null}
            // Space plays the one selected video; otherwise it holds the canvas for panning, as before.
            panActivationKeyCode={selectedVideo ? null : "Space"}
            multiSelectionKeyCode={["Shift", "Meta", "Control"]}
            selectionKeyCode="Shift"
            onNodeClick={onNodeClick}
            onNodeDoubleClick={(_, n) => (viewable(n) ? openViewer(n.id) : !(n.type === "media" && isLivePage(n.data)) && web.open(n.id))}
            onNodeContextMenu={onNodeContextMenu}
            onEdgeContextMenu={onEdgeContextMenu}
            onNodeDragStart={drag.onNodeDragStart}
            onNodeDrag={drag.onNodeDrag}
            onNodeDragStop={drag.onNodeDragStop}
            onPaneClick={(e) => placeAt(e, null)}
            onPaneContextMenu={onPaneContextMenu}
            onConnect={onConnect}
            connectionMode={ConnectionMode.Loose}
            onConnectEnd={onConnectEnd}
            connectionRadius={32}
            connectionLineComponent={ConnectionLine}
            nodesConnectable={ui.tool === "select" || ui.tool === "connector"}
            {...canvasProps(ui.tool)}
            // Two-finger scroll (and a mouse wheel) moves the board; pinch or ⌘+scroll zooms (FigJam, Figma).
            panOnScroll
            zoomOnScroll={false}
          >
            <BoardGrid />
            {liveHost() && !viewing && (
              <LivePages
                board={board.name}
                nodes={nodes}
                using={ui.tool === "select"}
                off={cover !== null || graph}
                color={color}
                full={livePage ? fullPage : null}
                onFull={setFullPage}
                onLoaded={pageLoaded}
                onLink={linkOut}
              />
            )}
            {/* Put away while cards are dragged: it would only follow the hand, and it comes back where they land. */}
            {barIds.length > 0 && <SelectionBar
              nodeIds={barIds}
              source={selectedSource}
              onOpenSource={openInBrowser}
              onSaveMedia={selectedPage ? () => media.askFromCard(selectedPage) : undefined}
              onTranscript={soundCard ? onTranscript : undefined}
              onView={oneMedia && viewable(oneMedia) ? () => openViewer(oneMedia.id) : undefined}
              transcriptOpen={reading && !lookView && !web.shown}
              onSimilar={lookCard && lookHost() ? onSimilar : undefined}
              similarOpen={!web.shown && isLookedAt}
              onPin={takesPin ? () => dispatch({ type: "tool", tool: "pin" }) : undefined}
              onComment={onComment}
              moreItems={moreItems()}
              memoColor={barMemoColor}
              onMemoColor={onMemoColor}
            />}
            {!viewing && <ZoomChip off={graph} />}
            {!viewing && <PinCard onDone={donePin} />}
          </ReactFlow>
          {viewerNode?.type === "media" && (
            <VideoViewer
              id={viewerNode.id}
              data={viewerNode.data}
              from={playback.time(viewerNode.id) ?? 0}
              onClose={(at) => {
                setViewerId(null);
                playback.seekTime(viewerNode.id, at);
                canvasEl.current?.focus({ preventScroll: true });
              }}
            />
          )}
          {paneAt && <PopMenu anchor={paneAt} label="Board actions" onClose={closePane} items={paneItems(paneAt)} />}
          {ctxAt && picked.length === 0 && edges.some((x) => x.selected) && <PopMenu anchor={ctxAt} label="Arrow actions" onClose={closeCtx} items={[deleteItem]} />}
          {ctxAt && picked.length > 0 && <PopMenu anchor={ctxAt} label="Item actions" onClose={closeCtx} items={contextItems()} />}
          {trashAllAsk && (
            <ConfirmDialog
              title={`Move ${inboxItems.length} Inbox ${inboxItems.length === 1 ? "file" : "files"} to the Trash?`}
              body="They leave the Inbox. You can put them back from the Trash in Finder."
              confirmLabel="Move to Trash"
              onCancel={() => setTrashAllAsk(false)}
              onConfirm={async () => {
                let failed = 0;
                for (const it of [...inboxItems]) await trashOne(it).catch(() => failed++);
                setTrashAllAsk(false);
                ingest.show(failed ? `${failed} couldn't be moved to the Trash` : "Moved the Inbox to the Trash");
                return null;
              }}
            />
          )}
          {exportAt && <PopMenu anchor={exportAt.at} label="Export as" onClose={() => setExportAt(null)} items={exportItems(exportAt.id)} />}
          </LiveContext.Provider>
          </SavedContext.Provider>
          </StillContext.Provider>
          </PinContext.Provider>
          </SeenContext.Provider>
          </PlaybackContext.Provider>
          </DropContext.Provider>
          </ToolContext.Provider>
          {hist.viewing && (
            <>
              <OldBoard view={hist} at={getViewport()} />
              <div className="old-bar" role="status">
                <span>{versionWhen(hist.viewing.version.at)}{hist.viewing.broken ? " can't be shown" : ", read-only"}</span>
                <button type="button" className="hist-btn" onClick={hist.back}>Back to now</button>
              </div>
            </>
          )}
          <InboxCard inert={viewing} items={inboxItems} onTake={onTake} />
          <Notices
            notice={notice}
            empty={nodes.length === 0}
            ingest={ingest}
            boardNote={boardNote}
            onBoardUndo={(dir) => void onBoardUndo(dir)}
            say={page === null ? notes.say : null}
            viewing={viewing}
            deleted={steps.deleted}
            claudeNote={claude.note}
            onHold={claude.hold}
            onUndoClaude={undoClaude}
            onCloseClaude={claude.close}
            onUndo={() => steps.step("undo")}
          />
          <FrameDraft from={draw.draft?.from ?? null} to={draw.draft?.to ?? null} />
          {draw.stroke && (
            <svg className="ink-draft" aria-hidden="true">
              <path d={inkPath(draw.stroke.flatMap((p) => [p.x, p.y]))} />
            </svg>
          )}
          <Toolbar tool={ui.tool} onTool={(tool) => dispatch({ type: "tool", tool })} form={shapeForm} onForm={setShapeForm} />
        </main>
        {page !== null && (
          <PageView
            wiki={notes.wiki}
            path={page}
            follow={follow}
            left={ui.leftOpen ? LEFT_W : 0}
            right={ui.rightOpen ? RIGHT_W : 0}
            cards={cards}
            dock={beside ? {
              width: pageWidth,
              drop: drag.overPage,
              head: (
                <DockHead
                  name={openPageName(page)}
                  onBack={notes.backBeside}
                  onRename={page.startsWith("wiki/") ? () => renamePage(page) : null}
                  onFull={() => notes.setBeside(false)}
                  onClose={() => void notes.closePage()}
                />
              ),
            } : null}
            saveRef={notes.saveRef}
            conflictRef={notes.conflictRef}
            frozen={notes.frozen}
            onFailed={notes.setFailed}
            onCreate={makePage}
            changes={pageActions.changes.marked}
            old={oldPage}
            onBack={pageHist.back}
            restoreRef={restorePage}
          >
            <SaidNote say={notes.say} className="pv-toast" />
          </PageView>
        )}
        {graph && fs && (
          <GraphView
            fs={fs}
            boards={boards}
            wiki={notes.wiki.index}
            ideas={openIdeas}
            looks={cards}
            connect={connect}
            start={graphStart.current}
            onOpen={openFromGraph}
            onConnect={joinFrom}
            onJoin={bond}
            arrows={arrows}
            onClose={closeGraph}
          >
            <SaidNote say={notes.say} />
          </GraphView>
        )}
        {/* Panels float over the canvas on a blurred, see-through material and slide in and out; opening one never moves the cards. */}
        <div className={ui.leftOpen ? "side side-l" : "side side-l is-closed"} inert={!ui.leftOpen}>
          <LeftPanel
            boards={boards}
            openId={board.name}
            onOpenBoard={onListedBoard}
            onNewBoard={onNewBoard}
            onSearch={() => setSearching(true)}
            onKeys={() => setKeysShown(true)}
            onGraph={fs && !viewing ? () => (graph ? closeGraph() : void openGraph()) : undefined}
            graphOpen={graph}
            onRenameBoard={onRenameBoard}
            onDeleteBoard={onDeleteBoard}
            onBoardCounts={onBoardCounts}
            rows={viewing ? oldRows : rows}
            inbox={viewing ? undefined : inboxActions}
            selectedIds={viewing ? oldPicked : selectedIds}
            collapsed={collapsed}
            onCollapsedChange={setCollapsed}
            onSelectRow={onLayerRow}
            prevSelected={prevSelected}
            tab={notes.tab}
            onTab={notes.setTab}
            onNewPage={notes.wiki.index ? () => makePage("") : null}
            pageOpen={cover !== null}
            openPages={<OpenPages pages={opened} selected={selectedIds} onPick={pickOpen} />}
            ideas={ideasPanel}
            pages={pageTree}
          />
        </div>
        <div className={rightShown && !graph ? "side side-r" : "side side-r is-closed"} inert={!rightShown || viewing || !!web.shown || beside || graph}>
          {rightPanel()}
        </div>
      </div>
    </div>
    </PagesContext.Provider>
  );
}
