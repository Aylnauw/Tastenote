import { isTypingTarget } from "./uiState";

type KeyInit = { key: string; code: string; metaKey: boolean; shiftKey: boolean };

/**
 * The Edit menu's Undo and Redo. A menu click has no key, so the same key the board listens for is
 * sent to what has the focus: the board steps its history, an editor that owns ⌘Z (the wiki page)
 * takes it. In a plain text field the key does nothing on its own, so the field's own undo runs.
 * `send` returns true when something took the key.
 */
export function runMenuHistory(
  kind: "undo" | "redo",
  d: { target: unknown; isTyping?: (t: unknown) => boolean; send: (target: unknown, init: KeyInit) => boolean; exec: (command: "undo" | "redo") => void },
): void {
  const handled = d.send(d.target, { key: "z", code: "KeyZ", metaKey: true, shiftKey: kind === "redo" });
  if (!handled && (d.isTyping ?? isTypingTarget)(d.target)) d.exec(kind);
}

/** The real thing, in the page. */
export function menuHistory(kind: "undo" | "redo"): void {
  runMenuHistory(kind, {
    target: document.activeElement ?? document.body,
    send: (target, init) => {
      const e = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      (target as Element).dispatchEvent(e);
      // A key that goes down comes up: the board puts the focus back on what an undo brought only then, and would
      // otherwise take it from the next field that is typed in.
      (target as Element).dispatchEvent(new KeyboardEvent("keyup", { ...init, bubbles: true }));
      return e.defaultPrevented;
    },
    exec: (c) => void document.execCommand(c),
  });
}
