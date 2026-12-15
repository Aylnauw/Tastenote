import { useEffect, useRef, useState } from "react";
import { isComposingKey, isolateModalKey } from "../board/uiState";

type Props = {
  title: string;
  confirmLabel: string;
  initial: string;
  /** Folders to choose from, or null. */
  folders: string[] | null;
  folder?: string;
  /** Which field has the focus first. */
  first?: "name" | "folder";
  /** What will happen, under the field; worked out from what is typed. */
  about?: (name: string) => string | null;
  /** Resolves to an error line, or null once done. */
  onConfirm: (name: string, folder: string) => Promise<string | null>;
  onCancel: () => void;
};

/** Names a page: a new one, or one to rename. The app's confirm dialog with a field. */
export function PageDialog({ title, confirmLabel, initial, folders, folder: start = "", first = "name", about, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(initial);
  const [folder, setFolder] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const input = ref.current?.querySelector("input");
    if (first === "folder") ref.current?.querySelector("select")?.focus();
    else {
      input?.focus();
      input?.select();
    }
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);

  const submit = async () => {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setError(null);
    try {
      setError(await onConfirm(name, folder));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      setWorking(false);
    }
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    isolateModalKey(e);
    if (isComposingKey(e.nativeEvent)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (!busy.current) onCancel();
    } else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      void submit();
    } else if (e.key === "Tab") {
      const items = [...(ref.current?.querySelectorAll<HTMLElement>("input, select, button:not(:disabled)") ?? [])];
      const i = items.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    }
  };
  const line = about?.(name) ?? null;

  return (
    <div className="dialog-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy.current) onCancel(); }}>
      <div ref={ref} className="dialog pd" role="dialog" aria-modal="true" aria-labelledby="pd-title" onKeyDown={onKeyDown}>
        <h2 id="pd-title">{title}</h2>
        <label>
          <span className="insp-label">Name</span>
          <input type="text" value={name} spellCheck={false} aria-invalid={error !== null} onChange={(e) => { setName(e.target.value); setError(null); }} />
        </label>
        {folders && (
          <label>
            <span className="insp-label">Folder</span>
            <select value={folder} onChange={(e) => setFolder(e.target.value)}>
              {folders.map((f) => <option key={f} value={f}>{f || "wiki"}</option>)}
            </select>
          </label>
        )}
        {line && <p>{line}</p>}
        {error && <p className="dialog-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="dialog-btn" disabled={working} onClick={onCancel}>Cancel</button>
          <button type="button" className="dialog-btn pd-go" disabled={working} onClick={() => void submit()}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
