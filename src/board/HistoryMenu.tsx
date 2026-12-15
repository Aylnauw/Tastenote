import { useEffect, useMemo, useRef } from "react";
import { historyDays } from "./historyRows";
import { Icon } from "./icons";
import type { HistoryState } from "./useHistory";
import { USER } from "./model/edit";

type Shown = { id: string; at: string; who: "claude" | "user"; text: string };
type Props<V extends Shown> = {
  /** What the history is of: the open board, or the open page. */
  of?: "board" | "page";
  /** The page has changes that began elsewhere, so they are not in the history. */
  left?: boolean;
  /** The title-bar History button: the menu hangs under it. */
  anchor: HTMLButtonElement;
  state: HistoryState;
  versions: V[];
  /** The version on screen. */
  viewing: { version: { id: string }; broken?: boolean } | null;
  busy: boolean;
  startFailed: boolean;
  /** What "Restore selected …" would bring back; null when nothing is selected. */
  selected: { id: string; noun: string } | null;
  onShow(v: V): void;
  onNow(): void;
  onStart(): void;
  onRestore(item?: { id: string; noun: string }): void;
  onClose(refocus: boolean): void;
};

/** Who did it: Claude's light badge, or the user's initial. */
export function Who({ who }: { who: "claude" | "user" }) {
  return who === "claude" ? (
    <span className="who is-claude" role="img" aria-label="Claude"><Icon name="claude" /></span>
  ) : (
    <span className="who" role="img" aria-label="You">{USER.slice(0, 1)}</span>
  );
}

const RIGHT = 17;

/** The history list under its button (mockup C). It stays open while an older version is shown, so the next one is a click away. */
export function HistoryMenu<V extends Shown>({ of = "board", left = false, anchor, state, versions, viewing, busy, startFailed, selected, onShow, onNow, onStart, onRestore, onClose }: Props<V>) {
  const ref = useRef<HTMLDivElement>(null);
  const days = useMemo(() => historyDays(versions), [versions]);
  const held = useRef(viewing !== null);
  held.current = viewing !== null;

  useEffect(() => {
    ref.current?.focus();
  }, []);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      // While a version is shown the canvas is there to look at and pick a card from.
      if (!held.current && !ref.current?.contains(t) && !anchor.contains(t)) onClose(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [anchor, onClose]);

  // Up and down walk the list.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(ref.current?.querySelectorAll<HTMLElement>(".hist-row") ?? [])];
    if (rows.length === 0) return;
    e.preventDefault();
    const i = rows.indexOf(document.activeElement as HTMLElement);
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))].focus();
  };

  return (
    <div ref={ref} className="hist" role="dialog" aria-label={`History of this ${of}`} tabIndex={-1} style={{ top: anchor.getBoundingClientRect().bottom + 8, right: RIGHT }} onKeyDown={onKeyDown}>
      {state === "on" && (
        <>
          {left && <p className="hist-note">This page has changes made outside Tastenote that are not committed. Tastenote saves your edits, and leaves them out of the history until you commit those changes.</p>}
          <div className="hist-list">
            <button type="button" className={viewing ? "hist-row" : "hist-row is-on"} aria-current={!viewing || undefined} onClick={onNow}>
              <span className="who is-now" />
              <span>Now</span>
            </button>
            {days.map((d) => (
              <section key={d.day} aria-label={d.day}>
                <h3>{d.day}</h3>
                {d.rows.map(({ version: v, time }) => {
                  const on = viewing?.version.id === v.id;
                  return (
                    <button key={v.id} type="button" className={on ? "hist-row is-on" : "hist-row"} aria-current={on || undefined} onClick={() => onShow(v)}>
                      <Who who={v.who} />
                      <span>{v.text}</span>
                      <time dateTime={v.at}>{time}</time>
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
          {viewing && !viewing.broken && (
            <div className="hist-do">
              <button type="button" className="hist-btn is-main" disabled={busy} onClick={() => onRestore()}>Restore {of}</button>
              {of === "board" && <button type="button" className="hist-btn" disabled={busy || !selected} title={selected ? undefined : "Select a card first"} onClick={() => selected && onRestore(selected)}>Restore selected {selected?.noun ?? "card"}</button>}
            </div>
          )}
        </>
      )}
      {state === "off" && (
        <div className="hist-off">
          <h2>History is off</h2>
          <p>Turn it on to see older versions of your boards and bring one back. It keeps text and layout on this Mac, never images or videos.</p>
          <button type="button" className="hist-btn is-main" disabled={busy} onClick={onStart}>Turn on history</button>
          {startFailed && <p role="alert">Couldn't turn it on. Your boards are not affected.</p>}
        </div>
      )}
      {state === "other" && of === "page" && (
        <div className="hist-off">
          <h2>No history here</h2>
          <p>The wiki's folder has no git repository, so there are no older versions to show. Your pages are saved all the same.</p>
        </div>
      )}
      {state === "other" && of === "board" && (
        <div className="hist-off">
          <h2>History is off</h2>
          <p>Your references folder already has a git repository of its own. Tastenote leaves it alone, so it can't keep a history here.</p>
        </div>
      )}
      {state === "nogit" && (
        <div className="hist-off">
          <h2>History needs git</h2>
          <p>This Mac has no git. Install Apple's command line tools by running xcode-select --install in Terminal, then open this menu again. Your boards work without it.</p>
        </div>
      )}
      {state === "failed" && (
        <div className="hist-off" role="alert">
          <h2>Couldn't read the history</h2>
          <p>Your {of}s are not affected. Close this menu and open it again to retry.</p>
        </div>
      )}
    </div>
  );
}
