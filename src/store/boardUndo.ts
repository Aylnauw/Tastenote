// ⌘Z for what is done to a whole board: renaming it, moving it to the Trash. The steps of a board's cards
// live in that board's own history; these sit under them, since opening another board starts that one afresh.

export type BoardAction =
  /** `from` is the name before. */
  | { kind: "rename"; from: string; to: string }
  /** `where`: the folder's place in the Trash, as `BoardFs.trashBoard` said. `open`: it was the board on screen, so it comes back on screen. */
  | { kind: "trash"; name: string; where: string; open: boolean };

/** What the app does for the stack; each resolves to an error text, or null when it worked. */
export type BoardOps = {
  rename(from: string, to: string): Promise<string | null>;
  /** Moves the board to the Trash and says where it is now. */
  trash(name: string): Promise<{ where: string } | string>;
  /** Brings the folder at `where` back as `name`, and opens it when `open`. */
  untrash(where: string, name: string, open: boolean): Promise<string | null>;
};

export type Said = { text: string; error: boolean };

const q = (name: string) => `“${name}”`;

/** What an error of the file layer means to the one who pressed ⌘Z. */
export function untrashErrorText(name: string, e: unknown): string {
  const m = String(e instanceof Error ? e.message : e);
  if (m.includes("already exists")) return `Couldn't bring ${q(name)} back: another board already has that name. Rename that one, then press ⌘Z again.`;
  if (m.includes("no longer in the Trash")) return `Couldn't bring ${q(name)} back: it is no longer in the Trash.`;
  return `Couldn't bring ${q(name)} back from the Trash.`;
}

/** Undo and redo of board actions, one after the other, newest on top. */
export function createBoardUndo(ops: BoardOps) {
  let done: BoardAction[] = [];
  let undone: BoardAction[] = [];
  let busy = false;

  /** `a` was just done by the user: nothing that was undone can be redone any more. */
  const record = (a: BoardAction) => {
    done = [...done, a];
    undone = [];
  };

  async function step(dir: "undo" | "redo"): Promise<Said | null> {
    const from = dir === "undo" ? done : undone;
    const a = from[from.length - 1];
    if (!a || busy) return null;
    busy = true;
    try {
      let result: Said;
      let next: BoardAction = a;
      if (a.kind === "rename") {
        const [x, y] = dir === "undo" ? [a.to, a.from] : [a.from, a.to];
        const err = await ops.rename(x, y);
        result = err ? { text: err, error: true } : { text: dir === "undo" ? `Renamed back to ${q(a.from)}` : `Renamed to ${q(a.to)} again`, error: false };
      } else if (dir === "undo") {
        const err = await ops.untrash(a.where, a.name, a.open);
        result = err ? { text: err, error: true } : { text: `Brought ${q(a.name)} back from the Trash`, error: false };
      } else {
        const r = await ops.trash(a.name);
        if (typeof r === "string") result = { text: r, error: true };
        else {
          next = { ...a, where: r.where };
          result = { text: `Moved ${q(a.name)} to the Trash again`, error: false };
        }
      }
      // One that cannot be taken back (the folder left the Trash) is dropped: ⌘Z goes on to the next.
      // …unless a name in use is all that is in the way: renaming that board and pressing ⌘Z again works.
      if (result.error && result.text.includes("already has that name")) return result;
      const rest = from.slice(0, -1);
      const to = dir === "undo" ? undone : done;
      if (dir === "undo") [done, undone] = [rest, result.error ? to : [...to, next]];
      else [undone, done] = [rest, result.error ? to : [...to, next]];
      return result;
    } finally {
      busy = false;
    }
  }

  return {
    record,
    undo: () => step("undo"),
    redo: () => step("redo"),
    has: (dir: "undo" | "redo") => (dir === "undo" ? done : undone).length > 0,
  };
}
