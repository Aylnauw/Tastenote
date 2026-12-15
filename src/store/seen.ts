import type { BoardFs } from "./fs";

// Which of Claude's messages the user has had open: "<board>/.seen.json", comment id to message id.
// Beside board.json, not in it: reading a thread is no edit, so it makes no undo step and no version.

export type Seen = Record<string, string>;
const rel = (board: string) => `${board}/.seen.json`;

function parse(text: string | null): Seen {
  try {
    const v: unknown = JSON.parse(text ?? "{}");
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

export const readSeen = async (fs: BoardFs, board: string): Promise<Seen> => parse(await fs.readText(rel(board)));

/** Adds one mark. Never makes a board folder that is gone (swapText). `here`: comments still on the board; marks of others go. */
export async function markSeen(fs: BoardFs, board: string, comment: string, message: string, here: ReadonlySet<string>): Promise<void> {
  let text = await fs.readText(rel(board));
  for (let tries = 0; tries < 5; tries++) {
    const next = Object.fromEntries([...Object.entries(parse(text)).filter(([id]) => here.has(id)), [comment, message]]);
    const r = await fs.swapText(rel(board), text, `${JSON.stringify(next)}\n`);
    if (r.ok) return;
    text = r.current;
  }
}
