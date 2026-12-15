import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { TOOLS } from "../../mcp/src/tools";
import { copyText, mcpHint, mcpLines, type McpInfo } from "./mcpInfo";
import { isolateModalKey } from "./uiState";

type Props = {
  /** The title-bar MCP button: the dialog hangs under it, ignores clicks on it and gives it the focus back on Esc. */
  anchor: HTMLButtonElement;
  /** Looked up once by the title bar; null until it is back. */
  info: McpInfo | null;
  onClose: (refocus: boolean) => void;
};

function CopyBlock({ id, label, text, onCopied }: { id: string; label: string; text: string; onCopied: (msg: string) => void }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    const ok = await copyText(text);
    onCopied(ok ? `${label} copied` : `Could not copy the ${label}`);
    if (!ok) return;
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <section className={copied ? "mcp-block is-copied" : "mcp-block"}>
      <div className="mcp-block-h">
        <h3 id={id}>{label}</h3>
        <button type="button" className="mcp-copy" aria-describedby={id} onClick={() => void copy()}>
          {copied ? (
            <>
              <Icon name="check" />
              Copied
            </>
          ) : (
            "Copy"
          )}
        </button>
      </div>
      <pre className="mcp-code" aria-labelledby={id}>{text}</pre>
    </section>
  );
}

function ToolList({ tools }: { tools: typeof TOOLS }) {
  return (
    <ul className="mcp-tools">
      {tools.map((t) => (
        <li key={t.name}>
          <code>{t.name}</code>
          <span>{t.short}</span>
        </li>
      ))}
    </ul>
  );
}

/** The MCP popover: whether the server can run, the two setup snippets and the tools Claude gets. */
export function McpDialog({ anchor, info, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");

  useEffect(() => {
    ref.current?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.contains(t)) onClose(false);
    };
    const key = (e: KeyboardEvent) => {
      // Delete, Space, V/H/N and the rest belong to the board: none may act behind the dialog.
      isolateModalKey(e);
      if (e.key === "Escape") {
        e.preventDefault();
        onClose(true);
      } else if (e.key === "Tab") {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
        if (items.length === 0) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === -1 || i === items.length - 1 ? 0 : i + 1;
        e.preventDefault();
        items[next].focus();
      }
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [anchor, onClose]);

  const r = anchor.getBoundingClientRect();
  const lines = info ? mcpLines(info) : null;
  const hint = lines ? mcpHint(lines.status) : null;
  // Right edges line up with the MCP button, kept 8px inside the window.
  const right = Math.max(8, window.innerWidth - r.right);

  return (
    <div
      ref={ref}
      className="mcp-pop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mcp-title"
      tabIndex={-1}
      style={{ top: r.bottom + 6, right }}
    >
      <div className="mcp-head">
        <h2 id="mcp-title">MCP</h2>
        {lines && (
          <p className={lines.status === "Ready" ? "mcp-status is-ready" : "mcp-status is-missing"} role="status">
            {lines.status === "Ready" && <i className="dot" aria-hidden="true" />}
            {lines.status}
          </p>
        )}
      </div>
      {hint && <p className="mcp-hint">{hint}</p>}
      {lines && (
        <>
          <CopyBlock id="mcp-cc" label="Claude Code" text={lines.claudeCode} onCopied={setSaid} />
          <CopyBlock id="mcp-desktop" label="Claude Desktop" text={lines.desktopJson} onCopied={setSaid} />
        </>
      )}
      <section className="mcp-block">
        <h3>What Claude can read</h3>
        <ToolList tools={TOOLS.filter((t) => !t.writes)} />
      </section>
      <section className="mcp-block">
        <h3>What Claude can change</h3>
        <p className="mcp-note">Claude works on your boards directly. What it adds or changes carries a mark. You can undo it, except for items you have edited since. It can answer in your comment threads, never edit, resolve or delete them. Your files, pins and earlier notes stay yours, and only you can restore an older version.</p>
        <ToolList tools={TOOLS.filter((t) => t.writes)} />
      </section>
      <span className="sr-only" aria-live="polite">{said}</span>
    </div>
  );
}
