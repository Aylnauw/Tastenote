import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { LeftTab } from "../wiki/useWiki";
import { Icon } from "./icons";
import { ConfirmDialog } from "./ConfirmDialog";
import { PopMenu, type MenuItem } from "./PopMenu";
import { MEDIA_ICON } from "./layers";
import { isComposingKey } from "./uiState";
import type { BoardRef, InboxItem } from "./types";
import type { BoardCounts } from "../store/boards";
import { boardRowState, trashBody, trashTitle } from "./boardList";
import { splitTail, visibleRows, type LayerRow } from "./layers";
import { SlideThumb } from "./SlideThumb";

type Props = {
  boards: BoardRef[];
  /** Name of the open board. */
  openId: string;
  onOpenBoard: (id: string) => void;
  /** Makes an "Untitled" board and opens it; renaming is up to the user. */
  onNewBoard: () => void;
  onSearch: () => void;
  onKeys: () => void;
  /** Shows or hides the graph; absent where there is nothing to draw it from. */
  onGraph?: () => void;
  graphOpen?: boolean;
  /** Resolves to an error text, or null once the board is renamed. */
  onRenameBoard: (id: string, raw: string) => Promise<string | null>;
  /** Resolves to an error text, or null once the board is in the Trash. */
  onDeleteBoard: (id: string) => Promise<string | null>;
  /** Media cards and files a board holds, for the confirmation. */
  onBoardCounts: (id: string) => Promise<BoardCounts>;
  rows: LayerRow[];
  selectedIds: string[];
  collapsed: Set<string>;
  onCollapsedChange: (next: Set<string>) => void;
  onSelectRow: (row: LayerRow) => void;
  /** Selection seen at the last render; kept by the board so closing the panel does not reset it. */
  prevSelected: RefObject<string[]>;
  tab: LeftTab;
  onTab: (tab: LeftTab) => void;
  /** Null until the wiki is open. */
  onNewPage: (() => void) | null;
  /** The Pages tab's list. */
  pages: React.ReactNode;
  /** The Ideas tab's list. */
  ideas: React.ReactNode;
  /** The pages open on the boards, above their list. */
  openPages?: React.ReactNode;
  /** A page is shown in the board's place: the open board's row leads back to it. */
  pageOpen: boolean;
  /** What waits in the Inbox, and what can be done with it (1.1.5). */
  inbox?: InboxActions;
};

export type InboxActions = {
  items: InboxItem[];
  /** Show in Finder and Move to Trash work in the app only. */
  native: boolean;
  onPlace(item: InboxItem): void;
  onPlaceAll(): void;
  onReveal(item?: InboxItem): void;
  onTrash(item: InboxItem): void;
  onTrashAll(): void;
};

/** The Inbox row and, opened, one row per waiting file: a click places it; right-click or ⋯ for the rest. */
function InboxNav({ inbox }: { inbox: InboxActions }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<{ at: DOMRect; item?: InboxItem } | null>(null);
  const at = (e: React.MouseEvent) => new DOMRect(e.clientX, e.clientY, 0, 0);
  const { items, native } = inbox;
  const itemMenu = (it: InboxItem): MenuItem[] => [
    { label: "Place on the board", onSelect: () => inbox.onPlace(it) },
    { label: "Show in Finder", disabled: !native, onSelect: () => inbox.onReveal(it) },
    "sep",
    { label: "Move to Trash", danger: true, disabled: !native, onSelect: () => inbox.onTrash(it) },
  ];
  const allMenu: MenuItem[] = [
    { label: `Place all ${items.length}`, onSelect: inbox.onPlaceAll },
    { label: "Show Inbox folder in Finder", disabled: !native, onSelect: () => inbox.onReveal() },
    "sep",
    { label: "Move all to Trash…", danger: true, disabled: !native, onSelect: inbox.onTrashAll },
  ];
  return (
    <>
      <div className="nav-row" onContextMenu={(e) => { e.preventDefault(); setMenu({ at: at(e) }); }}>
        <button type="button" className={open ? "nav-btn is-on" : "nav-btn"} aria-expanded={open} title={open ? "Hide the Inbox" : "See what waits in the Inbox"} onClick={() => setOpen(!open)}>
          <Icon name="inbox" weight={open ? "fill" : "regular"} />
          <span>Inbox</span>
          {items.length > 0 && <kbd>{items.length}</kbd>}
        </button>
        <button type="button" className="nav-more" aria-label="Inbox actions" title="Inbox actions" disabled={items.length === 0} onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect() })}>
          <Icon name="more" />
        </button>
      </div>
      {open && items.length === 0 && <div className="nav-empty">Nothing waiting. Files in iCloud Drive › Tastenote Inbox show up here.</div>}
      {open && items.length > 0 && <div className="nav-inbox">      {open && items.map((it) => (
        <div key={`${it.from}:${it.file}`} className="ly ly-inbox" style={{ "--d": 1 } as React.CSSProperties} onContextMenu={(e) => { e.preventDefault(); setMenu({ at: at(e), item: it }); }}>
          <i className="tw" />
          <button type="button" className="ly-main" title="Place it in the middle of the board" aria-label={`Place ${it.name} on the board`} onClick={() => inbox.onPlace(it)}>
            <span className="ly-pic">{it.src ? <img src={it.src} alt="" draggable={false} /> : <Icon name={MEDIA_ICON[it.kind]} />}</span>
            <RowName label={it.name} />
            {it.from === "icloud" && <small className="ly-from" title="From iCloud">iCloud</small>}
          </button>
          <button type="button" className="ly-more" aria-label={`Actions for ${it.name}`} title="More" onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect(), item: it })}>
            <Icon name="more" />
          </button>
        </div>
      ))}</div>}
      {menu && <PopMenu anchor={menu.at} label={menu.item ? menu.item.name : "Inbox"} items={menu.item ? itemMenu(menu.item) : allMenu} onClose={() => setMenu(null)} />}
    </>
  );
}

/** A row's name: the head shrinks with an ellipsis, the last 12 characters (the extension) never do. */
function RowName({ label }: { label: string }) {
  // No-break spaces keep a space at the head/tail seam from collapsing under nowrap.
  const [head, tail] = splitTail(label).map((t) => t.replace(/ /g, "\u00a0"));
  return (
    <span className="ly-name">
      {head && <span className="ly-head">{head}</span>}
      <span className="ly-tail">{tail}</span>
    </span>
  );
}

function Caret({ open, onToggle }: { open: boolean | null; onToggle?: () => void }) {
  if (open == null) return <i className="tw" />;
  if (!onToggle) {
    return (
      <i className={open ? "tw open" : "tw"}>
        <Icon name="caretR" />
      </i>
    );
  }
  return (
    <button
      type="button"
      className={open ? "tw open" : "tw"}
      aria-label={open ? "Collapse" : "Expand"}
      aria-expanded={open}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Icon name="caretR" />
    </button>
  );
}

/** Only rows that have a menu get the button (a board's Rename / Delete); a button that opens nothing is noise. */
function More({ onClick, of }: { onClick: (button: HTMLButtonElement) => void; of: string }) {
  return (
    <button
      type="button"
      className="ly-more"
      aria-label={`More for ${of}`}
      aria-haspopup="menu"
      title="More"
      onClick={(e) => { e.stopPropagation(); onClick(e.currentTarget); }}
    >
      <Icon name="more" />
    </button>
  );
}

/** One input row for naming a board: a new one (empty) or a rename (starts with the current name, selected). */
function BoardNameRow({ initial = "", open = true, placeholder, onSubmit, onDone }: {
  initial?: string;
  open?: boolean;
  placeholder?: string;
  onSubmit: (raw: string) => Promise<string | null>;
  onDone: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const submit = async (input: HTMLInputElement) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const err = await onSubmit(input.value);
      if (err === null) onDone();
      else setError(err);
    } finally {
      busy.current = false;
    }
  };
  return (
    <>
      <div className={open ? "ly board is-open" : "ly board"} style={{ "--d": 0 } as React.CSSProperties}>
        <i className="tw" />
        <input
          className="ly-input"
          type="text"
          aria-label="Board name"
          aria-invalid={error !== null}
          placeholder={placeholder}
          defaultValue={initial}
          spellCheck={false}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={() => setError(null)}
          onKeyDown={(e) => {
            if (isComposingKey(e.nativeEvent)) return;
            if (e.key === "Enter") { e.preventDefault(); void submit(e.currentTarget); }
            else if (e.key === "Escape") { e.preventDefault(); onDone(); }
          }}
          onBlur={(e) => {
            const v = e.currentTarget.value.trim();
            if ((v === "" || v === initial) && !busy.current) onDone();
          }}
        />
      </div>
      {error && <div className="ly-error" role="alert">{error}</div>}
    </>
  );
}

/** One row of the open board's list. Drawn again only when something of its own changes, however long the list is. */
const Row = memo(function Row({ row: r, selected, open, onToggle, onSelect }: { row: LayerRow; selected: boolean; open: boolean | null; onToggle(id: string): void; onSelect(row: LayerRow): void }) {
  const body = (
    <>
      <Icon name={r.icon} />
      <RowName label={r.label} />
      {r.count != null && <em>{r.count}</em>}
    </>
  );
  return (
    <div className={["ly", selected ? "is-sel" : "", r.kind === "inbox" ? "dim" : ""].filter(Boolean).join(" ")} style={{ "--d": r.depth } as React.CSSProperties} data-row={r.id}>
      <Caret open={open} onToggle={open === null ? undefined : () => onToggle(r.id)} />
      {r.kind === "inbox" ? (
        // Points at the waiting card on the canvas, where it is added (click, Enter or drag).
        <button type="button" className="ly-main" title="Show the Inbox card" onClick={() => document.querySelector<HTMLElement>(".inbox-grab")?.focus()}>
          {body}
        </button>
      ) : (
        <button type="button" className="ly-main" aria-label={r.label.replace(/\s+/g, " ").trim()} aria-pressed={selected} onClick={() => onSelect(r)}>
          {body}
        </button>
      )}
    </div>
  );
});

export function LeftPanel({ boards, openId, onOpenBoard, onNewBoard, onSearch, onKeys, onGraph, graphOpen, onRenameBoard, onDeleteBoard, onBoardCounts, rows, selectedIds, collapsed, onCollapsedChange, onSelectRow, prevSelected, tab, onTab, onNewPage, pages, ideas, openPages, pageOpen, inbox }: Props) {
  const parents = useMemo(() => new Set(rows.flatMap((r) => (r.parentId ? [r.parentId] : []))), [rows]);
  const view = useMemo(
    () => visibleRows(rows, collapsed, selectedIds, prevSelected.current),
    [rows, collapsed, selectedIds, prevSelected],
  );

  // A newly selected row inside a collapsed frame expands it. Store the set only when it changed.
  useEffect(() => {
    if (view.collapsed !== collapsed) onCollapsedChange(view.collapsed);
    prevSelected.current = selectedIds;
  }, [view.collapsed, collapsed, selectedIds, onCollapsedChange, prevSelected]);

  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<({ id: string } & BoardCounts) | null>(null);
  const [menu, setMenu] = useState<{ id: string; anchor: DOMRect } | null>(null);

  // Handlers that stay the same, so a row is not drawn again for them.
  const now = useRef({ collapsed: view.collapsed, onCollapsedChange, onSelectRow });
  now.current = { collapsed: view.collapsed, onCollapsedChange, onSelectRow };
  const onToggle = useCallback((id: string) => {
    const next = new Set(now.current.collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    now.current.onCollapsedChange(next);
  }, []);
  const onSelect = useCallback((row: LayerRow) => now.current.onSelectRow(row), []);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);

  return (
    <aside className="left">
      <div className="nav-actions">
        {(tab !== "pages" || onNewPage) && (
          <button type="button" className="nav-btn" onClick={tab === "pages" ? onNewPage! : onNewBoard}>
            <Icon name="plus" />
            <span>{tab === "pages" ? "New page" : "New board"}</span>
          </button>
        )}
        <button type="button" className="nav-btn" title="Search (⌘K)" onClick={onSearch}>
          <Icon name="search" />
          <span>Search</span>
          <kbd>⌘K</kbd>
        </button>
        {onGraph && (
          <button type="button" className={graphOpen ? "nav-btn is-on" : "nav-btn"} aria-pressed={!!graphOpen} onClick={onGraph}>
            <Icon name="graph" weight={graphOpen ? "fill" : "regular"} />
            <span>Graph</span>
          </button>
        )}
        {inbox && <InboxNav inbox={inbox} />}
      </div>
      <div className="seg left-tabs" role="tablist" aria-label="Show">
        <SlideThumb selector="button.on" />
        {(["boards", "pages", "ideas"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : undefined} onClick={() => onTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tab === "pages" && <div className="pt-scroll">{pages}</div>}
      {tab === "ideas" && <div className="pt-scroll">{ideas}</div>}
      {tab === "boards" && (
      <div className="tree">
        {openPages}
        <div className="side-h">Boards</div>
        {boards.map((b) => {
          const open = boardRowState(b.id, openId) === "open";
          return (
            <Fragment key={b.id}>
              {renaming === b.id ? (
                <BoardNameRow initial={b.name} open={open} onSubmit={(raw) => onRenameBoard(b.id, raw)} onDone={() => setRenaming(null)} />
              ) : (
                <div className={open ? "ly board is-open" : "ly board"} style={{ "--d": 0 } as React.CSSProperties}>
                  <Caret open={open} />
                  <button
                    type="button"
                    className="ly-main"
                    aria-current={open && !pageOpen ? "true" : undefined}
                    onClick={() => { if (!open || pageOpen) onOpenBoard(b.id); }}
                    onDoubleClick={() => setRenaming(b.id)}
                  >
                    {b.thumb ? <img src={b.thumb} alt="" /> : <span className="ly-thumb"><Icon name="board" /></span>}
                    <span>{b.name}</span>
                  </button>
                  <More of={b.name} onClick={(button) => setMenu({ id: b.id, anchor: button.getBoundingClientRect() })} />
                </div>
              )}
              {open && view.rows.map((r) => r.kind === "inbox" && inbox ? null : (
                <Row key={r.id} row={r} selected={selected.has(r.id)} open={parents.has(r.id) ? !view.collapsed.has(r.id) : null} onToggle={onToggle} onSelect={onSelect} />
              ))}
            </Fragment>
          );
        })}
      </div>
      )}
      <button type="button" className="keys-btn" onClick={onKeys}>
        <span>Keyboard shortcuts</span>
        <kbd>⌘/</kbd>
      </button>
      {menu && (
        <PopMenu
          anchor={menu.anchor}
          align="right"
          label={`More for ${menu.id}`}
          onClose={() => setMenu(null)}
          items={[
            { label: "Rename", onSelect: () => setRenaming(menu.id) },
            "sep",
            {
              label: "Delete…",
              danger: true,
              onSelect: () => {
                const id = menu.id;
                void onBoardCounts(id).then((c) => setDeleting({ id, ...c }));
              },
            },
          ]}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={trashTitle(deleting.id)}
          body={trashBody(deleting)}
          confirmLabel="Move to Trash"
          onConfirm={async () => {
            const err = await onDeleteBoard(deleting.id);
            if (err === null) setDeleting(null);
            return err;
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </aside>
  );
}
