import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Icon } from "./icons";
import { McpDialog } from "./McpDialog";
import { copyText, mcpDot, mcpLines, useMcpInfo } from "./mcpInfo";
import { PopMenu, type MenuItem } from "./PopMenu";
import { isComposingKey } from "./uiState";
import type { BoardRef } from "./types";

type Props = {
  boardName: string;
  boards: BoardRef[];
  /** The last save failed (or is stuck): the board on disk is behind. */
  notSaved?: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onNewBoard: () => void;
  onOpenBoard: (id: string) => void;
  /** Resolves to an error text, or null once renamed. */
  onRenameBoard: (id: string, raw: string) => Promise<string | null>;
  /** The open board as Markdown, built when Share asks for it. */
  boardMarkdown: () => string;
  /** Makes a page of the wiki from the board; null while no wiki is open. */
  onWriteUp: (() => void) | null;
  historyOpen: boolean;
  onHistory: () => void;
  /** The history menu, hung under its button. */
  historyMenu: (anchor: HTMLButtonElement) => ReactNode;
  /** The name of the page shown in the board's place, or null. */
  page: string | null;
  /** Renames the open page; null for one that is only read. */
  onRenamePage: (() => void) | null;
  /** Puts the open page beside the board; null when no page covers it. */
  onBeside: (() => void) | null;
};

type Menu = { which: "board" | "share"; anchor: DOMRect } | null;

export function Titlebar({ boardName, boards, notSaved = false, leftOpen, rightOpen, onToggleLeft, onToggleRight, canBack, canForward, onBack, onForward, onNewBoard, onOpenBoard, onRenameBoard, boardMarkdown, onWriteUp, historyOpen, onHistory, historyMenu, page, onRenamePage, onBeside }: Props) {
  const native = isTauri();
  const mcpRef = useRef<HTMLButtonElement>(null);
  const historyRef = useRef<HTMLButtonElement>(null);
  const [mcpOpen, setMcpOpen] = useState(false);
  const mcpInfo = useMcpInfo();
  const mcpStatus = mcpInfo ? mcpLines(mcpInfo).status : null;
  const closeMcp = useCallback((refocus: boolean) => {
    setMcpOpen(false);
    if (refocus) mcpRef.current?.focus();
  }, []);
  const [menu, setMenu] = useState<Menu>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  // A short line next to Share after a copy ("Copied", "Couldn't copy").
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1800);
    return () => clearTimeout(t);
  }, [flash]);
  // Absolute path of the references folder (Tauri only), for Show in Finder and Copy folder path.
  const [root, setRoot] = useState<string | null>(null);
  useEffect(() => {
    if (native) invoke<string>("refs_root").then(setRoot, () => setRoot(null));
  }, [native]);
  const folder = root ? `${root.replace(/\/$/, "")}/${boardName}` : null;

  const copy = async (text: string, done: string) => setFlash((await copyText(text)) ? done : "Couldn't copy");
  const shareItems: MenuItem[] = [
    ...(onWriteUp ? [{ label: "Write up as page…", onSelect: onWriteUp }] : []),
    { label: "Copy as Markdown", onSelect: () => void copy(boardMarkdown(), "Copied as Markdown") },
    { label: "Copy folder path", disabled: !folder, onSelect: () => folder && void copy(folder, "Path copied") },
    "sep",
    { label: "Show in Finder", disabled: !folder, onSelect: () => folder && void revealItemInDir(folder).catch(() => setFlash("Couldn't open Finder")) },
  ];
  const boardItems: MenuItem[] = [
    ...boards.map((b): MenuItem => ({ label: b.name, checked: b.id === boardName, onSelect: () => { if (b.id !== boardName) onOpenBoard(b.id); } })),
    "sep",
    { label: "Rename", onSelect: () => { setRenameError(null); setRenaming(true); } },
    { label: "New board", onSelect: onNewBoard },
  ];

  const submitRename = async (input: HTMLInputElement) => {
    const v = input.value.trim();
    if (v === "" || v === boardName) { setRenaming(false); return; }
    const err = await onRenameBoard(boardName, v);
    if (err === null) setRenaming(false);
    else setRenameError(err);
  };

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className={native ? "lights is-native" : "lights"} data-tauri-drag-region>
        {!native && (
          <>
            <i />
            <i />
            <i />
          </>
        )}
      </div>
      <button className="tb" aria-label="Left panel" title="Left panel" aria-pressed={leftOpen} onClick={onToggleLeft}>
        <Icon name="sidebar" />
      </button>
      <button className={canBack ? "tb" : "tb dim"} aria-label="Back" title="Back" disabled={!canBack} onClick={onBack}>
        <Icon name="back" />
      </button>
      <button className={canForward ? "tb" : "tb dim"} aria-label="Forward" title="Forward" disabled={!canForward} onClick={onForward}>
        <Icon name="fwd" />
      </button>
      {page !== null ? (
        <div className="page-name" title={onRenamePage ? "Double-click to rename" : undefined} onDoubleClick={onRenamePage ?? undefined}>
          <Icon name="file" />
          <span>{page}</span>
        </div>
      ) : renaming ? (
        <div className="board-name is-editing">
          <img src="/app-icon-40.png" alt="" />
          <input
            className="board-name-input"
            aria-label="Board name"
            aria-invalid={renameError !== null}
            defaultValue={boardName}
            autoFocus
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
            onChange={() => setRenameError(null)}
            onKeyDown={(e) => {
              if (isComposingKey(e.nativeEvent)) return;
              e.stopPropagation();
              if (e.key === "Enter") { e.preventDefault(); void submitRename(e.currentTarget); }
              else if (e.key === "Escape") { e.preventDefault(); setRenaming(false); }
            }}
            onBlur={(e) => void submitRename(e.currentTarget)}
          />
          {renameError && <span className="save-state" role="alert">{renameError}</span>}
        </div>
      ) : (
        <button
          type="button"
          className="board-name"
          aria-haspopup="menu"
          aria-expanded={menu?.which === "board"}
          title="Boards · double-click to rename"
          onClick={(e) => setMenu({ which: "board", anchor: e.currentTarget.getBoundingClientRect() })}
          onDoubleClick={() => { setMenu(null); setRenameError(null); setRenaming(true); }}
        >
          <img src="/app-icon-40.png" alt="" />
          <span className="board-name-text">{boardName}</span>
          <Icon name="chev" className="chev" />
        </button>
      )}
      {notSaved && (
        <span className="save-state" role="status">
          Not saved
        </span>
      )}
      {page === null && (
        <button className="tb new" aria-label="New board" title="New board" onClick={onNewBoard}>
          <Icon name="plus" />
        </button>
      )}
      <div className="tb-right" data-tauri-drag-region>
        {flash && <span className="tb-flash" role="status">{flash}</span>}
        {page === null && (
        <button
          className="tb lbl"
          title="Share"
          aria-haspopup="menu"
          aria-expanded={menu?.which === "share"}
          onClick={(e) => setMenu({ which: "share", anchor: e.currentTarget.getBoundingClientRect() })}
        >
          <Icon name="share" />
          <span>Share</span>
        </button>
        )}
        {onBeside && (
          <button className="tb lbl" title="Show beside the board" onClick={onBeside}>
            <Icon name="beside" />
            <span>Beside board</span>
          </button>
        )}
        <button ref={historyRef} className="tb lbl history-btn" title="History" aria-haspopup="dialog" aria-expanded={historyOpen} onClick={onHistory}>
          <Icon name="clock" />
          <span>History</span>
        </button>
        {historyOpen && historyRef.current && createPortal(historyMenu(historyRef.current), document.body)}
        <button
          ref={mcpRef}
          className="tb lbl mcp"
          title={`MCP: ${mcpStatus ?? "checking"}`}
          aria-label={`MCP, ${mcpStatus ?? "checking"}`}
          aria-haspopup="dialog"
          aria-expanded={mcpOpen}
          onClick={() => setMcpOpen((o) => !o)}
        >
          <Icon name="mcp" />
          <span>MCP</span>
          <i className="dot" style={{ background: mcpDot(mcpStatus) }} />
        </button>
        {mcpOpen && mcpRef.current && createPortal(<McpDialog anchor={mcpRef.current} info={mcpInfo} onClose={closeMcp} />, document.body)}
        <button className="tb" aria-label="Right panel" title="Right panel" aria-pressed={rightOpen} onClick={onToggleRight}>
          <Icon name="sidebarR" />
        </button>
      </div>
      {menu?.which === "board" && <PopMenu anchor={menu.anchor} items={boardItems} onClose={closeMenu} label="Boards" />}
      {menu?.which === "share" && <PopMenu anchor={menu.anchor} items={shareItems} onClose={closeMenu} align="right" label="Share" />}
    </header>
  );
}
