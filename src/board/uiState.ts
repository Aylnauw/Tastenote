export type Tool = "select" | "hand" | "text" | "frame" | "memo" | "pen" | "connector" | "shape" | "emoji" | "comment" | "pin";
export type UiState = { tool: Tool; leftOpen: boolean; rightOpen: boolean };
export const initialUi: UiState = { tool: "select", leftOpen: true, rightOpen: true };

export type UiAction = { type: "tool"; tool: Tool } | { type: "toggleLeft" } | { type: "toggleRight" };

export function uiReducer(s: UiState, a: UiAction): UiState {
  switch (a.type) {
    case "tool":
      return { ...s, tool: a.tool };
    case "toggleLeft":
      return { ...s, leftOpen: !s.leftOpen };
    case "toggleRight":
      return { ...s, rightOpen: !s.rightOpen };
  }
}

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2;

export type KeyLike = {
  key: string;
  code?: string;
  isComposing?: boolean;
  keyCode?: number;
  repeat?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  target?: unknown;
};

/**
 * A key event that belongs to an IME. WKWebView fires compositionend before the keydown that confirms a
 * Korean syllable, so that keydown has isComposing false but keyCode 229.
 */
export function isComposingKey(e: { isComposing?: boolean; keyCode?: number }): boolean {
  return e.isComposing === true || e.keyCode === 229;
}

export function isTypingTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const t = target as { tagName?: unknown; isContentEditable?: unknown };
  if (t.isContentEditable === true) return true;
  const tag = typeof t.tagName === "string" ? t.tagName.toUpperCase() : "";
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** A focused button, link or role=button: Space and Enter belong to it. */
export function isPressTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const t = target as { tagName?: unknown; getAttribute?: (n: string) => string | null };
  const tag = typeof t.tagName === "string" ? t.tagName.toUpperCase() : "";
  return tag === "BUTTON" || tag === "A" || t.getAttribute?.("role") === "button";
}

/**
 * For a modal's capture-phase key handler: every key except Tab (which the focus trap handles) is
 * kept from reaching the board's window shortcuts. No preventDefault, so Enter and Space still press
 * the focused button. Returns true when the key was stopped.
 */
export function isolateModalKey(e: { key: string; stopPropagation(): void }): boolean {
  if (e.key === "Tab") return false;
  e.stopPropagation();
  return true;
}

function inRightPanel(target: unknown): boolean {
  const t = target as { closest?: (sel: string) => unknown } | null;
  return !!t?.closest?.("aside.right");
}

export function isDeleteKey(e: KeyLike): boolean {
  if (e.key !== "Delete" && e.key !== "Backspace") return false;
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (isComposingKey(e)) return false;
  if (isTypingTarget(e.target)) return false;
  // On a focused button in the right panel the key is not the board's;
  // layer rows in the left panel are buttons too and still delete (M5b).
  return !(isPressTarget(e.target) && inRightPanel(e.target));
}

const TOOL_BY_CODE: Record<string, Tool> = {
  KeyV: "select", KeyH: "hand", KeyT: "text", KeyF: "frame", KeyN: "memo", KeyP: "pen", KeyL: "connector", KeyS: "memo", KeyR: "shape", KeyE: "emoji", KeyC: "comment", KeyI: "pin",
};
const TOOL_BY_KEY: Record<string, Tool> = {
  v: "select", h: "hand", t: "text", f: "frame", n: "memo", p: "pen", l: "connector", s: "memo", r: "shape", e: "emoji", c: "comment", i: "pin",
};

export function keyToTool(e: KeyLike): Tool | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (isTypingTarget(e.target)) return null;
  if (isComposingKey(e)) return null;
  // The physical key wins, so tools work under a Korean input source; `key` is the fallback.
  const byCode = TOOL_BY_CODE[e.code ?? ""];
  if (byCode) return byCode;
  return TOOL_BY_KEY[e.key.toLowerCase()] ?? null;
}

export function formatZoom(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

/**
 * A drag on empty canvas draws a selection box, so the trackpad's three-finger drag (a left-button drag
 * to the page) selects; two-finger scroll, Space+drag, the Hand tool and a middle or right drag move the
 * board (user, 2026-12-11; before: a drag panned and Shift+drag selected).
 */
export function canvasProps(tool: Tool) {
  const pan: boolean | number[] = [1, 2];
  const dragPan: number[] = [0, 1, 2];
  switch (tool) {
    case "hand":
      return { panOnDrag: true as boolean | number[], selectionOnDrag: false, elementsSelectable: false, nodesDraggable: false };
    case "frame":
    case "memo":
    case "text":
    case "shape":
    case "emoji":
    case "pen":
    case "comment":
    case "pin":
      return { panOnDrag: pan, selectionOnDrag: false, elementsSelectable: false, nodesDraggable: false };
    case "connector":
      return { panOnDrag: dragPan, selectionOnDrag: false, elementsSelectable: true, nodesDraggable: false };
    default:
      return { panOnDrag: pan, selectionOnDrag: true, elementsSelectable: true, nodesDraggable: true };
  }
}

/** "Today, 14:32", "Yesterday, 09:05", "13 Dec, 14:32" (with the year when it is another one), local time. */
export function whenText(at: string, now = new Date()): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  const day = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  const date = day(d) === day(now) ? "Today" : day(d) === day(yesterday) ? "Yesterday" : `${d.getDate()} ${month}${d.getFullYear() === now.getFullYear() ? "" : ` ${d.getFullYear()}`}`;
  return `${date}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}
