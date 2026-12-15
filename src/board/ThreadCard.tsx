import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { focusSoon } from "./focusSoon";
import { Who } from "./HistoryMenu";
import { versionWhen } from "./historyRows";
import { Icon } from "./icons";
import { CLAUDE, messagesOf } from "./model/thread";
import type { CommentData } from "./types";
import { isComposingKey } from "./uiState";

type Props = {
  data: CommentData;
  /** What the user was writing here; kept while the board is open. */
  draft: string;
  onDraft(text: string): void;
  onReply(): void;
  onResolve(): void;
  onClose(): void;
  /** The user's first message was double-clicked. */
  onEdit(): void;
};

/** "14:02" today, "12 Dec 14:02" before. */
const when = (at: string) => versionWhen(at).replace(/^Today /, "");

/** The whole thread beside its pin (mockup A): read, answer, resolve. */
export function ThreadCard({ data, draft, onDraft, onReply, onResolve, onClose, onEdit }: Props) {
  const all = messagesOf(data);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => focusSoon(() => field.current), []);
  // The newest message is in view, also when Claude's comes in.
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [all.length]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);
  const [sent, setSent] = useState(0);
  const send = () => {
    if (draft.trim() === "") return;
    onReply();
    setSent((n) => n + 1);
  };

  return (
    <div
      className="thread nodrag nopan nowheel"
      role="dialog"
      aria-label={`Comment by ${data.author}`}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // Letters, Delete and the arrows belong to the thread, not to the board behind it.
        e.stopPropagation();
        if (e.key === "Escape" && !isComposingKey(e.nativeEvent)) onClose();
      }}
    >
      <div className="thread-h">
        <span>{data.resolved ? "Resolved, " : ""}{all.length === 1 ? "1 message" : `${all.length} messages`}</span>
        <button type="button" className={data.resolved ? "thread-btn is-on" : "thread-btn"} aria-pressed={data.resolved === true} aria-label={data.resolved ? "Reopen" : "Resolve"} title={data.resolved ? "Reopen" : "Resolve"} onClick={onResolve}>
          <Icon name="check" />
        </button>
        <button type="button" className="thread-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="thread-list" ref={list}>
        {all.map((m) => (
          <div className="thread-msg" key={m.id}>
            <div className="thread-by">
              <Who who={m.author === CLAUDE ? "claude" : "user"} />
              <b>{m.author === CLAUDE ? "Claude" : "You"}</b>
              {m.at && <time dateTime={m.at}>{when(m.at)}</time>}
            </div>
            <p onDoubleClick={m.id === "" && m.author !== CLAUDE ? onEdit : undefined}>{m.text}</p>
          </div>
        ))}
      </div>
      <div className="thread-reply">
        <textarea
          ref={field}
          rows={1}
          value={draft}
          placeholder="Reply"
          aria-label="Reply, Enter to send, Shift+Enter for a new line, Esc to close"
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || isComposingKey(e.nativeEvent)) return;
            e.preventDefault();
            send();
          }}
        />
        <button type="button" className="thread-send" aria-label="Send reply" title="Send (Enter)" disabled={draft.trim() === ""} onClick={() => { send(); field.current?.focus(); }}>
          <Icon name="send" />
        </button>
      </div>
      <span className="sr-only" aria-live="polite">{sent > 0 ? "Reply sent" : ""}</span>
    </div>
  );
}
