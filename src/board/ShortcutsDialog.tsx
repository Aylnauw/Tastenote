import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { isolateModalKey } from "./uiState";

type Row = [keys: string, what: string];
/** Every shortcut the app answers to. One that is added in the code is added here. */
export const SHORTCUTS: { title: string; rows: Row[] }[] = [
  {
    title: "Anywhere",
    rows: [["⌘K", "Search"], ["⇧⌘I", "New idea"], ["⌘Z", "Undo"], ["⇧⌘Z", "Redo"], ["⌘/", "This list"]],
  },
  {
    title: "Tools",
    rows: [["V", "Select"], ["H", "Hand"], ["T", "Text"], ["F", "Frame"], ["N", "Memo"], ["P", "Pen"], ["L", "Connector"], ["R", "Shape"], ["E", "Emoji"], ["C", "Comment"], ["I", "Pin"], ["Esc", "Back to Select"]],
  },
  {
    title: "Board",
    rows: [["⌘V", "Paste a picture, file or link"], ["⌘A", "Select all"], ["⌘D", "Duplicate"], ["⌥⌘G", "Frame the selection"], ["⌫", "Delete"], ["↩", "Edit what is selected"], ["Space", "Drag to move the board"], ["⌘=  ⌘−", "Zoom in, out"], ["⌘0", "Zoom to 100%"], ["⇧1", "Zoom to fit"], ["⇧2", "Zoom to selection"]],
  },
  {
    title: "Video card",
    rows: [["Space", "Play, pause"], ["Comma  Period", "One frame back, forward"]],
  },
  {
    title: "Page",
    rows: [["⌘B", "Bold"], ["⌘I", "Italic"], ["⌘L", "Checkbox"], ["⌘F", "Find"], ["⌘G  ⇧⌘G", "Next, previous match"], ["Tab  ⇧Tab", "Indent a list item, undo it"], ["⌘↩", "Open the link at the cursor"]],
  },
  {
    title: "Graph",
    rows: [["↩", "Open what is picked"], ["⌫", "Remove the picked link"], ["⌘=  ⌘−", "Zoom in, out"], ["Esc", "One step back"]],
  },
];

/** ⌘/: what the keys do. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      isolateModalKey(e);
      if (e.key === "Tab") e.preventDefault();
      if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.code === "Slash")) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (before?.isConnected) before.focus();
    };
  }, [onClose]);
  return createPortal(
    <div className="dialog-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className="dialog keys" role="dialog" aria-modal="true" aria-labelledby="keys-title" tabIndex={-1}>
        <h2 id="keys-title">Keyboard shortcuts</h2>
        <div className="keys-cols">
          {SHORTCUTS.map((g) => (
            <section key={g.title}>
              <h3>{g.title}</h3>
              <dl>
                {g.rows.map(([k, what]) => (
                  <div key={k + what}>
                    <dt>{what}</dt>
                    <dd>{k.split("  ").map((one) => <kbd key={one}>{one}</kbd>)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
