import type { ChangeDesc, Text } from "@codemirror/state";
import type { Conflict } from "../store/textMerge";

/** A line both sides changed, with where the user's version is in the editor now. */
export type Placed = { from: number; to: number; theirs: string; ours: string };

export const placed = (list: Conflict[], length: number): Placed[] => list.map((c) => ({ from: Math.min(c.at, length), to: Math.min(c.at + c.ours.length, length), ours: c.ours, theirs: c.theirs }));

/** The same lines after an edit: what is typed in them belongs to them, what is typed before does not. */
export function moved(c: Placed, changes: ChangeDesc): Placed {
  if (c.from === c.to) {
    const at = changes.mapPos(c.from, 1);
    return { ...c, from: at, to: at };
  }
  const from = changes.mapPos(c.from, 1);
  // Without a newline of its own (the end of the page) the line goes on where it is typed on.
  return { ...c, from, to: Math.max(from, changes.mapPos(c.to, c.to === changes.length ? 1 : -1)) };
}

/** The edit that puts the other version in the place of the user's. */
export function theirsIn(c: Placed, doc: Text): { from: number; to: number; insert: string } {
  const atEnd = c.to === doc.length;
  const openEnd = atEnd && doc.length > 0 && doc.sliceString(doc.length - 1) !== "\n";
  if (!openEnd) return { from: c.from, to: c.to, insert: c.theirs };
  // The page ends without a newline, and goes on doing so.
  const text = c.theirs.replace(/\n$/, "");
  return { from: c.from, to: c.to, insert: c.from === doc.length && c.from === c.to && text !== "" ? `\n${text}` : text };
}
