import type { ReactNode } from "react";
import { changeTitle } from "../store/changes";
import type { NotesUi } from "../wiki/useWiki";
import { deletedText } from "./deleteNote";
import { Icon } from "./icons";
import { holdNotice } from "./noticeTimer";
import type { ClaudeNote } from "./useClaudeNote";
import type { Deleted } from "./useUndoSteps";

/** What the app said about the last rename or Trash move of a board, and the ⌘Z that takes it back. */
export type BoardNote = { text: string; error: boolean; at: number; action: "undo" | "redo" | null };

/** Resting the pointer on a notice, or tabbing into it, keeps it. */
const HOLD = { onPointerEnter: () => holdNotice(true), onPointerLeave: () => holdNotice(false), onFocus: () => holdNotice(true), onBlur: () => holdNotice(false) };

/** What a page or the wiki has to say, with its Undo. */
export function SaidNote({ say, className = "ingest-notice toast" }: { say: NotesUi["say"]; className?: string }) {
  if (!say) return null;
  const Box = className === "pv-toast" ? "div" : "p";
  return (
    <Box className={className} role="status" {...HOLD}>
      <span>{say.text}</span>
      {say.undo && <button type="button" onClick={say.undo}>Undo</button>}
    </Box>
  );
}

type Props = {
  /** In the middle of the canvas, instead of everything else (loading, load error). */
  notice?: string;
  /** A new board says how to start. */
  empty: boolean;
  ingest: { notice: string | null };
  boardNote: BoardNote | null;
  onBoardUndo(dir: "undo" | "redo"): void;
  say: NotesUi["say"];
  /** An older version is on screen: what is said about the board of now waits. */
  viewing: boolean;
  deleted: Deleted | null;
  claudeNote: ClaudeNote | null;
  onHold(held: boolean): void;
  onUndoClaude(rec: NonNullable<ClaudeNote["rec"]>): void;
  onCloseClaude(): void;
  /** Takes back the board's last step. */
  onUndo(): void;
};

/** The messages over the canvas. The ones above the toolbar share one place: the first that has something to say gets it. */
export function Notices(props: Props) {
  const { notice, empty } = props;
  if (notice) return <p className="canvas-notice" role="alert">{notice}</p>;
  return (
    <>
      {empty && <p className="canvas-notice canvas-hint">Drop videos, images or links here, or paste with ⌘V.</p>}
      {aboveToolbar(props)}
    </>
  );
}

function aboveToolbar({ ingest, boardNote, onBoardUndo, say, viewing, deleted, claudeNote, onHold, onUndoClaude, onCloseClaude, onUndo }: Props): ReactNode {
  if (ingest.notice) {
    return (
      <p className="ingest-notice" role="alert" {...HOLD}>
        {ingest.notice}
      </p>
    );
  }
  if (boardNote) {
    const { action } = boardNote;
    return (
      <p className="ingest-notice toast" role={boardNote.error ? "alert" : "status"} key={boardNote.at} {...HOLD}>
        <span>{boardNote.text}</span>
        {action && (
          <>
            <button type="button" onClick={() => onBoardUndo(action)}>{action === "undo" ? "Undo" : "Redo"}</button>
            <kbd>{action === "undo" ? "⌘Z" : "⇧⌘Z"}</kbd>
          </>
        )}
      </p>
    );
  }
  return (
    <>
      <SaidNote say={say} />
      {!viewing && deleted && (
        <p className="ingest-notice toast" role="status" key={deleted.at} {...HOLD}>
          <span>{deletedText(deleted.n, deleted.files)}</span>
          <button type="button" onClick={onUndo}>Undo</button>
          <kbd>⌘Z</kbd>
        </p>
      )}
      {!viewing && !deleted && claudeNote && (
        <p className="ingest-notice toast" role="status" key={claudeNote.at} onPointerEnter={() => onHold(true)} onPointerLeave={() => onHold(false)}>
          {!claudeNote.own && <Icon name="claude" />}
          <span>{claudeNote.rec ? changeTitle(claudeNote.rec) : claudeNote.text}</span>
          {claudeNote.rec && <button type="button" onFocus={() => onHold(true)} onBlur={() => onHold(false)} onClick={() => onUndoClaude(claudeNote.rec!)}>Undo</button>}
          {claudeNote.own?.undo && (
            <>
              <button type="button" onClick={() => { onCloseClaude(); onUndo(); }}>Undo</button>
              <kbd>⌘Z</kbd>
            </>
          )}
        </p>
      )}
    </>
  );
}
