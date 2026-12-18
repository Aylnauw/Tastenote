import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isolateModalKey } from "./uiState";

type Props = {
  title: string;
  body: string;
  confirmLabel: string;
  /** Resolves to an error line (the dialog stays open) or null once done. */
  onConfirm: () => Promise<string | null>;
  onCancel: () => void;
};

/** Centered confirmation over a dimmed window. Cancel has the focus, Esc cancels, Tab stays inside. */
export function ConfirmDialog({ title, body, confirmLabel, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const key = (e: KeyboardEvent) => {
      // The board's window shortcuts (Delete, Space, V/H/N) must not act behind the dialog.
      isolateModalKey(e);
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy.current) onCancel();
      } else if (e.key === "Tab") {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
        if (items.length === 0) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === items.length - 1 ? 0 : i + 1;
        e.preventDefault();
        items[next].focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (before?.isConnected) before.focus();
    };
  }, [onCancel]);

  const confirm = async () => {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setError(null);
    try {
      const err = await onConfirm();
      if (err !== null) setError(err);
    } finally {
      busy.current = false;
      setWorking(false);
    }
  };

  // On the body: inside the left panel its dimming would end at the right one.
  return createPortal(
    <div className="dialog-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy.current) onCancel(); }}>
      <div ref={ref} className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title" aria-describedby="dialog-body">
        <h2 id="dialog-title">{title}</h2>
        <p id="dialog-body">{body}</p>
        {error && <p className="dialog-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button ref={cancelRef} type="button" className="dialog-btn" disabled={working} onClick={onCancel}>Cancel</button>
          <button type="button" className="dialog-btn danger" disabled={working} onClick={() => void confirm()}>{confirmLabel}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
