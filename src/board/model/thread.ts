import type { CommentData, Reply } from "../types";

// A comment and its replies. No browser imports: the MCP server loads it too.

export const CLAUDE = "Claude";
/** One message of a thread; the comment itself is the first, with the id "". */
export type Message = { id: string; author: string; text: string; at?: string };

export const messagesOf = (d: CommentData): Message[] => [{ id: "", author: d.author, text: d.text, ...(d.at ? { at: d.at } : {}) }, ...(d.replies ?? [])];

function replyId(taken: Reply[]): string {
  for (;;) {
    const id = `r-${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    if (!taken.some((r) => r.id === id)) return id;
  }
}

/** The thread with one more message; the same thread when there are no words. */
export function addReply(d: CommentData, author: string, text: string, at = new Date()): CommentData {
  const words = text.trim();
  if (words === "") return d;
  const replies = d.replies ?? [];
  return { ...d, replies: [...replies, { id: replyId(replies), author, text: words, at: at.toISOString() }] };
}

/** How a message is noted as read: its id and time, so that the note still counts once the message is gone. */
const markOf = (m: Message) => `${m.id}@${m.at ?? ""}`;

/** The mark of Claude's newest message while the user has not seen it; `seen`: the last mark noted. Null: nothing new. */
export function unreadOf(d: CommentData, seen: string | undefined): string | null {
  const all = messagesOf(d);
  const last = all.map((m) => m.author).lastIndexOf(CLAUDE);
  if (last < 0) return null;
  if (seen === undefined) return markOf(all[last]);
  const at = all.findIndex((m) => markOf(m) === seen);
  const read = at >= 0 ? at >= last : (all[last].at ?? "") <= seen.slice(seen.indexOf("@") + 1);
  return read ? null : markOf(all[last]);
}
