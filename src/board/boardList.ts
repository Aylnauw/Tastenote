import type { BoardCounts } from "../store/boards";

export function boardRowState(id: string, openId: string): "open" | "closed" {
  return id === openId ? "open" : "closed";
}

export const trashTitle = (name: string) => `Move “${name}” to the Trash?`;

const count = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** What the delete dialog says is in the board: its canvas by kind (only what there is), then the folder's files. */
export function trashBody(c: BoardCounts): string {
  const on = [
    c.cards && count(c.cards, "card"),
    c.notes && count(c.notes, "note"),
    c.comments && count(c.comments, "comment"),
    c.frames && count(c.frames, "frame"),
    c.drawings && count(c.drawings, "drawing"),
    c.pages && count(c.pages, "page card"),
  ].filter(Boolean) as string[];
  const canvas = on.length === 0 ? "An empty canvas" : `${on.length === 1 ? on[0] : `${on.slice(0, -1).join(", ")} and ${on[on.length - 1]}`} on the canvas`;
  return `${canvas}; ${count(c.files, "file")} in the folder go with it. ⌘Z undoes it, or take it out of the Trash in Finder.`;
}

export function renameErrorText(e: "empty" | "exists" | "missing"): string {
  return e === "missing" ? "That board is no longer on disk." : createErrorText(e);
}

export function createErrorText(e: "empty" | "exists"): string {
  return e === "exists" ? "A board with that name already exists." : "Name the board.";
}
