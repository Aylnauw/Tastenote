import { type ChangeRecord, changeTitle, itemChange } from "../store/changes";
import type { Left } from "../store/sync";
import { Icon } from "./icons";
import { whenText } from "./uiState";

export type ShownChange = { rec: ChangeRecord; left: Left };
type Props = { onUndo(rec: ChangeRecord): void };

/** Undo, or why there is none: already undone, or only what the user changed or built on is left. */
function UndoButton({ change: { rec, left }, onUndo }: { change: ShownChange } & Props) {
  if (left === "no") return <span className="cl-done">Undone</span>;
  if (left !== "yes") return <span className="cl-done" title="You changed it or built on it since, so it stays">{rec.items.length > 1 ? `${left.kept} of ${rec.items.length} kept` : "Kept"}</span>;
  return <button type="button" className="cl-undo" aria-label={`Undo: ${changeTitle(rec)}`} onClick={() => onUndo(rec)}>{rec.items.length > 1 ? `Undo all ${rec.items.length}` : "Undo"}</button>;
}

/** On a selected item: what Claude did to it and when. `at` without a `change`: its record is no longer kept. */
export function ItemChange({ id, made, at, change, onUndo }: { id: string; made: boolean; at: string; change?: ShownChange } & Props) {
  const what = change && itemChange(change.rec, id);
  return (
    <section className="cl" aria-label="Claude">
      <h3 className="insp-label">Claude</h3>
      <p className="cl-what"><Icon name="claude" />{what ? what.text : made ? "Added this" : "Changed this"}</p>
      {what?.was && <p className="cl-was"><span>Before: </span>{what.was}</p>}
      <time className="cl-when" dateTime={at}>{whenText(at)}</time>
      {change && <UndoButton change={change} onUndo={onUndo} />}
    </section>
  );
}

/** With nothing selected: Claude's last changes to this board, those made while it was closed included. */
export function RecentChanges({ changes, onUndo }: { changes: ShownChange[] } & Props) {
  if (changes.length === 0) return null;
  return (
    <section className="cl" aria-label="Claude's changes">
      <h3 className="insp-label">Claude's changes</h3>
      <ul className="cl-list">
        {changes.map((c) => (
          <li key={c.rec.id}>
            <div>
              <p className="cl-what">{changeTitle(c.rec).replace(/^Claude (.)/, (_, x: string) => x.toUpperCase())}</p>
              <time className="cl-when" dateTime={c.rec.at}>{whenText(c.rec.at)}</time>
            </div>
            <UndoButton change={c} onUndo={onUndo} />
          </li>
        ))}
      </ul>
    </section>
  );
}
