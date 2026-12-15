import { memo, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PopMenu } from "../board/PopMenu";
import { Icon } from "../board/icons";
import { buildTree, type TreeNode } from "./tree";
import type { WikiData } from "./useWiki";

type Props = {
  wiki: WikiData;
  openPath: string | null;
  /** Folders whose open state differs from the usual: wiki folders start open, the read-only ones closed. */
  toggled: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onOpenPage: (path: string) => void;
  onRename: (path: string) => void;
  onMove: (path: string) => void;
  onDelete: (path: string) => void;
  onBeside: (path: string) => void;
  /** Puts a page on the board: at a point of the window, or in the middle of it. */
  onPlace: (path: string, at?: { x: number; y: number }) => void;
};

/** The left panel's Pages tab. */
export const PageTree = memo(function PageTree({ wiki, openPath, toggled, onToggle, onOpenPage, onRename, onMove, onDelete, onBeside, onPlace }: Props) {
  const [drag, setDrag] = useState<{ name: string; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  // A row pulled off the list becomes a card where it is let go on the board. Esc lets it go nowhere.
  const grab = (e: React.PointerEvent, path: string, name: string) => {
    dragged.current = false;
    if (e.button !== 0) return;
    const from = { x: e.clientX, y: e.clientY };
    const move = (m: PointerEvent) => {
      if (!dragged.current && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 6) return;
      dragged.current = true;
      setDrag({ name, x: m.clientX, y: m.clientY });
    };
    const end = (u?: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      setDrag(null);
      if (u && dragged.current && document.elementFromPoint(u.clientX, u.clientY)?.closest("main.canvas")) onPlace(path, { x: u.clientX, y: u.clientY });
    };
    const up = (u: PointerEvent) => end(u);
    const cancel = () => end();
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !dragged.current) return;
      k.preventDefault();
      k.stopPropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };
  const [menu, setMenu] = useState<{ path: string; anchor: DOMRect } | null>(null);
  const index = wiki.index;
  const tree = useMemo(() => (index ? buildTree([...index.pages.keys()], index.pages.get("_index.md")?.text ?? "") : null), [index]);

  if (!wiki.state) return null;
  if (!wiki.state.root || wiki.state.problem) {
    return (
      <div className="pt-closed">
        <p role={wiki.state.problem ? "alert" : undefined}>{wiki.state.problem ?? "Read and link your Knowledge Wiki here. The files stay where they are."}</p>
        <button type="button" className="pt-open" onClick={() => void (wiki.state!.root ? wiki.reload() : wiki.open())}>
          {wiki.state.root ? "Try again" : "Open Knowledge Wiki"}
        </button>
      </div>
    );
  }
  if (!tree) return <p className="pt-note">Reading the wiki…</p>;

  const rows = (nodes: TreeNode[], depth: number, startOpen: boolean): React.ReactNode =>
    nodes.map((n) => {
      const style = { "--d": depth } as React.CSSProperties;
      if (n.kind === "page") {
        const on = n.path === openPath;
        return (
          <div key={n.path} className={on ? "ly is-sel" : "ly"} style={style} data-page={n.path}>
            <i className="tw" />
            <button type="button" className="ly-main" aria-current={on ? "page" : undefined} title={n.name} onPointerDown={(e) => grab(e, n.path, n.name)} onClick={() => { if (!dragged.current) onOpenPage(n.path); }} onDoubleClick={n.path.startsWith("wiki/") ? () => onRename(n.path) : undefined}>
              <Icon name="file" />
              <span>{n.name}</span>
            </button>
            {n.path.startsWith("wiki/") && (
              <button type="button" className="ly-more" aria-label={`More for ${n.name}`} aria-haspopup="menu" title="More" onClick={(e) => setMenu({ path: n.path, anchor: e.currentTarget.getBoundingClientRect() })}>
                <Icon name="more" />
              </button>
            )}
          </div>
        );
      }
      // The folder holding the open page is never closed over it by default.
      const open = toggled.has(n.key) !== (startOpen || !!openPath?.startsWith(`${n.key}/`));
      return (
        <div key={n.key} className="pt-folder">
          <div className="ly" style={style}>
            <i className={open ? "tw open" : "tw"}>
              <Icon name="caretR" />
            </i>
            <button type="button" className="ly-main" aria-expanded={open} onClick={() => onToggle(n.key)}>
              <Icon name="folder" />
              <span>{n.name}</span>
              {!open && <em>{n.count}</em>}
            </button>
          </div>
          {open && rows(n.children, depth + 1, startOpen)}
        </div>
      );
    });

  return (
    <>
      <div className="pt">{rows(tree.pages, 0, true)}</div>
      {tree.readOnly.length > 0 && (
        <div className="pt">
          <div className="side-h">Read only</div>
          {rows(tree.readOnly, 0, false)}
        </div>
      )}
      {menu && <PopMenu anchor={menu.anchor} align="right" label="Page" onClose={() => setMenu(null)} items={[{ label: "Open beside the board", onSelect: () => onBeside(menu.path) }, { label: "Add to board", onSelect: () => onPlace(menu.path) }, { label: "Rename", onSelect: () => onRename(menu.path) }, { label: "Move…", onSelect: () => onMove(menu.path) }, { label: "Move to Trash…", onSelect: () => onDelete(menu.path) }]} />}
      {drag && createPortal(<div className="page-ghost" style={{ left: drag.x, top: drag.y }}><Icon name="file" /><span>{drag.name}</span></div>, document.body)}
      {wiki.skipped.length > 0 && (
        <p className="pt-note" role="status" title={wiki.skipped.map(([p, why]) => `${p}: ${why}`).join("\n")}>
          {wiki.skipped.length === 1 ? "1 page could not be read." : `${wiki.skipped.length} pages could not be read.`}
        </p>
      )}
    </>
  );
});
