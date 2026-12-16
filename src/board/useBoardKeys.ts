import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction, useEffect, useRef } from "react";
import type { Edge } from "@xyflow/react";
import type { BoardState } from "../store/live";
import { videoKey } from "../video/keys";
import type { Playback } from "../video/PlaybackContext";
import { focusedNodeId, focusIsFree, focusNode, focusSelectedNode, isLayerRow, nodeElement, onBoardTarget, onFrames } from "./dom";
import { askItem, EDIT_TEXT, OPEN_THREAD, RENAME_FRAME } from "./events";
import { historyKey } from "./model/history";
import { deselect, selectOnly } from "./model/selection";
import { menuClosedRecently } from "./PopMenu";
import type { BoardNode } from "./types";
import { isDeleteKey, isTypingTarget, keyToTool, type Tool, type UiAction } from "./uiState";

type Opts = {
  canvasEl: RefObject<HTMLElement | null>;
  latest: MutableRefObject<BoardState>;
  setNodes: Dispatch<SetStateAction<BoardNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  dispatch: Dispatch<UiAction>;
  tool: Tool;
  /** An older version is on screen: no key reaches the board behind it. */
  viewing: boolean;
  /** A page or the graph covers the board: only the keys that work from anywhere do. */
  covered: boolean;
  selectedVideo: { id: string; play: string } | null;
  playback: Playback;
  onStep(dir: "undo" | "redo"): void;
  /** Deletes the selection and says so; false when nothing was selected. */
  onDelete(): boolean;
  onDuplicate(): void;
  onFrameSelection(): void;
  /** Opens the menu of the selection at this place. */
  onMenu(at: DOMRect): void;
  onPinCard(id: string): void;
  onOpenPage(path: string): void;
  onSearch(): void;
  onIdea(): void;
  onShortcuts(): void;
};

type Modifiers = { shift?: boolean; alt?: boolean };
/** ⌘ (or Ctrl) with a letter or sign: by its place on the keyboard, so it works under a Korean input source, else by what it types. */
function isCmd(e: KeyboardEvent, code: string, key: string, { shift = false, alt = false }: Modifiers = {}): boolean {
  return (e.metaKey || e.ctrlKey) && e.shiftKey === shift && e.altKey === alt && (e.code === code || e.key.toLowerCase() === key);
}

const within = (t: EventTarget | null, selector: string) => t instanceof Element && !!t.closest(selector);
const isOpen = (selector: string) => !!document.querySelector(selector);
const isSelected = (s: BoardState, id: string) => !!s.nodes.find((n) => n.id === id)?.selected;

/** From a layer row, the row that takes the focus once it is deleted: the next one (or the one before), so a list can be cleaned up key by key. */
function rowAfter(row: HTMLElement): string | undefined {
  const rows = [...document.querySelectorAll<HTMLElement>("aside.left [data-row]")];
  const at = rows.indexOf(row);
  const depth = (r: HTMLElement) => Number(r.style.getPropertyValue("--d")) || 0;
  if (at < 0) return undefined;
  // Skip the deleted frame's own children (deeper rows right after it).
  return (rows.slice(at + 1).find((r) => depth(r) <= depth(row)) ?? rows[at - 1])?.dataset.row;
}

/** The card whose middle is nearest to the middle of `box`. */
function nearestCard(box: DOMRect | null): HTMLElement | undefined {
  const middle = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const at = box ? middle(box) : { x: 0, y: 0 };
  const far = (el: HTMLElement) => { const p = middle(el.getBoundingClientRect()); return Math.hypot(p.x - at.x, p.y - at.y); };
  return [...document.querySelectorAll<HTMLElement>(".react-flow__node:not(.react-flow__node-frame)")].sort((a, b) => far(a) - far(b))[0];
}

/**
 * The board's keyboard: its shortcuts, and where the focus goes after a key or a click took away what had it.
 * The listeners are added once and read the newest options when a key comes.
 */
export function useBoardKeys(opts: Opts) {
  const now = useRef(opts);
  now.current = opts;
  const { canvasEl, latest, setNodes, setEdges, dispatch } = opts;

  useEffect(() => {
    /** The keyboard is not the board's to handle: something else stands in its place. */
    const away = () => now.current.viewing || now.current.covered;
    const selectNode = (id: string) => setNodes((ns) => selectOnly(ns, id));

    /** Set by an undo: once its key is let go, focus goes to what it brought back. */
    let refocusSelected = false;

    // ---- shortcuts: each returns true when the key was its own ----

    /** Keys that work from anywhere, also over a page or the graph. */
    const anywhere = (e: KeyboardEvent): boolean => {
      const modal = isOpen('[aria-modal="true"]');
      // An idea, from anywhere, a page being written included.
      if (isCmd(e, "KeyI", "i", { shift: true })) { if (!modal) now.current.onIdea(); }
      else if (isCmd(e, "KeyK", "k")) now.current.onSearch();
      else if (isCmd(e, "Slash", "/")) { if (!modal) now.current.onShortcuts(); }
      else return false;
      e.preventDefault();
      return true;
    };

    const onSelection = (e: KeyboardEvent): boolean => {
      const typing = isTypingTarget(e.target);
      // By the key's place only: ⌥ changes what it types.
      if (isCmd(e, "KeyG", "", { alt: true }) && !typing) {
        e.preventDefault();
        now.current.onFrameSelection();
        return true;
      }
      // ⌘D duplicates (FigJam); the browser's bookmark shortcut never runs.
      if (isCmd(e, "KeyD", "d") && !typing) {
        e.preventDefault();
        if (onBoardTarget(e.target) || within(e.target, ".react-flow__node-toolbar, aside.right")) now.current.onDuplicate();
        return true;
      }
      // ⌘A selects every card on the board. On a button or panel it would select the app's own text; it does nothing there.
      if (isCmd(e, "KeyA", "a") && (onBoardTarget(e.target) || !typing)) {
        e.preventDefault();
        if (!onBoardTarget(e.target)) return true;
        setNodes((ns) => ns.map((n) => (n.selected || n.hidden ? n : { ...n, selected: true })));
        // From the bare canvas, focus goes to a selected card so the arrow keys nudge the selection.
        if (e.target instanceof Element && !e.target.closest(".react-flow__node")) requestAnimationFrame(() => focusSelectedNode());
        return true;
      }
      return false;
    };

    const onUndo = (e: KeyboardEvent): boolean => {
      const dir = historyKey(e);
      if (!dir) return false;
      // In a text field the field's own undo runs. Otherwise ⌘Z works from anywhere in the window (Figma), so the
      // Undo the toast offers always runs; only an open menu or dialog keeps it.
      if (isTypingTarget(e.target) || within(e.target, "[role=dialog], .pop-menu")) return true;
      e.preventDefault();
      now.current.onStep(dir);
      refocusSelected = true;
      return true;
    };

    const onDelete = (e: KeyboardEvent): boolean => {
      if (!isDeleteKey(e)) return false;
      // Only from the board itself (a card, an arrow, the canvas): Backspace on any button, menu or field leaves the board alone.
      if (!onBoardTarget(e.target)) return true;
      const row = e.target instanceof Element && isLayerRow(e.target) ? e.target.closest<HTMLElement>("[data-row]") : null;
      // From a layer row Delete removes what is visibly selected, and only when that row's item is part of it:
      // a row that merely has the focus ring never deletes anything (nor the canvas selection behind it).
      if (row) {
        const { nodes, edges } = latest.current;
        if (![...nodes, ...edges].some((x) => x.id === row.dataset.row && x.selected)) {
          e.preventDefault();
          return true;
        }
      }
      const next = row && rowAfter(row);
      if (!now.current.onDelete()) return true;
      e.preventDefault();
      // The next row takes the focus ring but nothing is selected (Figma), so a second Delete never removes it by surprise.
      if (next) setTimeout(() => document.querySelector<HTMLElement>(`aside.left [data-row="${CSS.escape(next)}"] button`)?.focus(), 30);
      return true;
    };

    /** Tab from the selected, focused card goes to its selection bar first, not through every other card; ⇧Tab goes back. */
    const onBarTab = (e: KeyboardEvent): boolean => {
      if (e.key !== "Tab") return false;
      const first = document.querySelector<HTMLElement>(".ctx button:not(:disabled)");
      if (e.shiftKey) {
        if (!first || e.target !== first) return false;
        e.preventDefault();
        focusSelectedNode();
        return true;
      }
      const id = focusedNodeId();
      if (e.metaKey || e.ctrlKey || e.altKey || !id || !first || !isSelected(latest.current, id)) return false;
      e.preventDefault();
      first.focus();
      return true;
    };

    /** ⇧F10 opens the menu of the focused card or the selected arrow (the Mac keyboard has no menu key). */
    const onMenuKey = (e: KeyboardEvent): boolean => {
      if (e.key !== "F10" || !e.shiftKey) return false;
      const { nodes, edges } = latest.current;
      if (edges.some((x) => x.selected) && !nodes.some((n) => n.selected)) {
        e.preventDefault();
        const r = document.querySelector(".react-flow__edge.selected")?.getBoundingClientRect();
        if (r) now.current.onMenu(new DOMRect(r.left + r.width / 2, r.top + r.height / 2, 0, 0));
        return true;
      }
      const id = focusedNodeId();
      const el = id ? nodeElement(id) : null;
      if (!id || !el) return false;
      e.preventDefault();
      if (!isSelected(latest.current, id)) selectNode(id);
      const r = el.getBoundingClientRect();
      now.current.onMenu(new DOMRect(r.left + 12, r.top + Math.min(r.height, 40), 0, 0));
      return true;
    };

    const onVideoKey = (e: KeyboardEvent): boolean => {
      const { selectedVideo: video, playback } = now.current;
      const key = videoKey(e, video);
      if (!key || !video) return false;
      e.preventDefault();
      if (key === "toggle") playback.toggle(video.id);
      else playback.step(video.id, key === "next" ? 1 : -1);
      return true;
    };

    /** Enter on one selected item: with the pin tool it pins the card as a whole; else a frame gets its name field, a memo its text, a comment its thread, a page opens. */
    const onEnter = (e: KeyboardEvent): boolean => {
      if (e.key !== "Enter" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return false;
      if (isTypingTarget(e.target) || within(e.target, "button, [role=button], a")) return false;
      const picked = latest.current.nodes.filter((n) => n.selected);
      if (picked.length !== 1) return false;
      const [n] = picked;
      if (now.current.tool === "pin" && n.type === "media" && !n.data.copying) now.current.onPinCard(n.id);
      else if (e.shiftKey) return false;
      else if (n.type === "frame") askItem(RENAME_FRAME, n.id);
      else if (n.type === "page") now.current.onOpenPage(n.data.page);
      else if (n.type === "memo") askItem(EDIT_TEXT, n.id);
      else if (n.type === "comment") askItem(OPEN_THREAD, n.id);
      else return false;
      e.preventDefault();
      return true;
    };

    const onToolKey = (e: KeyboardEvent) => {
      // Esc drops any tool back to Select (Figma, FigJam); a menu or field that took the key has already handled it.
      if (e.key === "Escape" && !e.defaultPrevented && !isTypingTarget(e.target)) return dispatch({ type: "tool", tool: "select" });
      // Tool letters work from the board and the toolbar, not while a panel or top-bar control has focus.
      if (!onBoardTarget(e.target) && !within(e.target, ".toolbar-wrap")) return;
      const tool = keyToTool(e);
      if (tool) dispatch({ type: "tool", tool });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (now.current.viewing || anywhere(e) || now.current.covered) return;
      // Keys pressed in the web panel or the page beside the board are never the board's; ⌘A there would select the whole window's text.
      if (within(e.target, ".wp, .pvd")) {
        if (!isTypingTarget(e.target) && (e.metaKey || e.ctrlKey) && (e.code === "KeyA" || e.key.toLowerCase() === "a")) e.preventDefault();
        return;
      }
      if (onSelection(e) || onUndo(e) || onDelete(e) || onBarTab(e) || onMenuKey(e) || onVideoKey(e) || onEnter(e)) return;
      onToolKey(e);
    };

    /** Esc on the board clears the selection, every time (React Flow's own Esc on a card toggles it back on). */
    const onEscCapture = (e: KeyboardEvent) => {
      // A page that fills the window: Esc puts it back, with its card still selected.
      if (e.key !== "Escape" || e.defaultPrevented || away() || document.querySelector(".live-full")) return;
      const take = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      // Esc in the selection bar goes back to the card it belongs to.
      if (within(e.target, ".react-flow__node-toolbar") && !isOpen(".pop-menu")) {
        take();
        focusSelectedNode();
        return;
      }
      if (!onBoardTarget(e.target) || isOpen(".pop-menu, [role=dialog], .frame-label-edit")) return;
      const { nodes, edges } = latest.current;
      if (!nodes.some((n) => n.selected) && !edges.some((x) => x.selected)) {
        // Nothing left to clear: React Flow's own Esc would select the focused card again, so Esc never adds a selection.
        if (within(e.target, ".react-flow__node, .react-flow__edge")) take();
        return;
      }
      take();
      setNodes(deselect);
      setEdges(deselect);
      dispatch({ type: "tool", tool: "select" });
    };

    // ---- focus: after a key that removed or blurred the focused element (delete, undo, Esc, Enter in a field),
    // it goes to the selected card, else the nearest card, never the page body ----

    let hadFocus = false;
    let lastNode: string | null = null;
    let lastBox: DOMRect | null = null;
    /** Whether the last thing you did was with the pointer or with Tab/arrows: a mouse user gets no focus ring after a delete. */
    let viaPointer = true;
    /** Focus is being put somewhere as a resting place, not a choice: it does not select. */
    let resting = false;

    const onPointerDownCapture = () => { viaPointer = true; };
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === "Tab" || e.key.startsWith("Arrow")) viaPointer = false;
      hadFocus = !focusIsFree();
      lastNode = focusedNodeId();
      lastBox = lastNode ? document.activeElement!.getBoundingClientRect() : null;
    };
    const onKeyUp = () => {
      if (refocusSelected) {
        refocusSelected = false;
        // A restored card is hidden until measured; try for a few frames.
        onFrames(focusSelectedNode, 12);
        return;
      }
      if (!hadFocus || away()) return;
      requestAnimationFrame(() => {
        resting = true;
        requestAnimationFrame(() => { resting = false; });
        if (!focusIsFree()) return;
        if (isOpen("[role=dialog], [aria-modal=true], .pop-menu") || menuClosedRecently()) return;
        if (lastNode && nodeElement(lastNode)) focusNode(lastNode);
        else if (focusSelectedNode()) return;
        else if (viaPointer) document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
        else nearestCard(lastBox)?.focus({ preventScroll: true });
      });
    };
    /** Tab onto a card selects it (Figma), so the panel and bar follow the keyboard. */
    const onFocusIn = (e: FocusEvent) => {
      if (viaPointer || resting || away()) return;
      const id = e.target instanceof HTMLElement && e.target.classList.contains("react-flow__node") ? e.target.dataset.id : undefined;
      if (!id || isSelected(latest.current, id)) return;
      selectNode(id);
      setEdges(deselect);
    };
    /** Safety net: whatever removed the focused element (a menu item, a board switch, a rename), focus never rests on the page body. */
    const onFocusOut = () => {
      // Runs after the key-driven focus fixes (next card after a delete, the restored card after undo) have had their turn.
      setTimeout(() => {
        if (away() || !focusIsFree() || isOpen("[role=dialog], [aria-modal=true], .pop-menu")) return;
        if (!focusSelectedNode()) canvasEl.current?.focus({ preventScroll: true });
      }, 120);
    };

    // The library credit stays visible but is not a Tab stop between the zoom chip and the inbox.
    document.querySelector(".react-flow__attribution a")?.setAttribute("tabindex", "-1");
    window.addEventListener("keydown", onEscCapture, true);
    window.addEventListener("keydown", onKeyDownCapture, true);
    window.addEventListener("pointerdown", onPointerDownCapture, true);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onEscCapture, true);
      window.removeEventListener("keydown", onKeyDownCapture, true);
      window.removeEventListener("pointerdown", onPointerDownCapture, true);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [canvasEl, latest, setNodes, setEdges, dispatch]);
}
