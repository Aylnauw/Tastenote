import type { BoardNode } from "./types";

/** How many picture, video, audio and link cards went: their files stay in the folder and wait in the Inbox. */
export const filesLeft = (before: BoardNode[], after: BoardNode[]): number => {
  const kept = new Set(after.map((n) => n.id));
  return before.filter((n) => n.type === "media" && !kept.has(n.id)).length;
};

/** The words under a delete: what went, and where its files are now. */
export function deletedText(items: number, files: number): string {
  const head = `Deleted ${items === 1 ? "1 item" : `${items} items`}`;
  if (files === 0) return head;
  return `${head} · ${files === 1 ? "its file is" : "their files are"} in the Inbox`;
}
