import { refText } from "../store/refLinks";
import { pageName } from "../store/wiki";
import { pinTimeText } from "./model/pins";
import { frameName } from "./layers";
import { messagesOf } from "./model/thread";
import { inReadingOrder } from "./toPage";
import type { BoardNode } from "./types";

const flat = (t: string) => t.trim().replace(/\s*\n+\s*/g, " ");
const ROW = 3;

/**
 * A board, or one frame of it, as the text of a page: each frame a heading, its cards with what the
 * pins say, then its notes. Every word on the board comes along; nothing is added to it.
 */
export function writeUp(board: string, nodes: BoardNode[], frame?: string): string {
  const ids = new Set(nodes.map((n) => n.id));
  const under = (id: string | null) => inReadingOrder(nodes.filter((n) => (n.parentId && ids.has(n.parentId) ? n.parentId : null) === id));
  const said = (host: string | null): string[] => under(host).flatMap((n) => (n.type === "comment" ? messagesOf(n.data).filter((m) => m.text.trim()).map((m) => `- ${m.author}: ${flat(m.text)}`) : []));
  const section = (id: string | null, depth: number): string[] => {
    const parts: string[] = [];
    let row: string[] = [];
    const endRow = () => {
      for (let i = 0; i < row.length; i += ROW) parts.push(row.slice(i, i + ROW).join(" "));
      row = [];
    };
    const notes: string[] = [];
    const inner: string[] = [];
    for (const n of under(id)) {
      if (n.type === "media") {
        if (n.data.copying) continue;
        const ref = refText(board, n.data.file, n.data.name);
        const about = [
          ...(n.data.reason?.trim() ? [`- ${flat(n.data.reason)}`] : []),
          ...(n.data.pins ?? []).map((p) => `- ${p.kind === "steal" ? "Steal" : "Skip"}: ${flat(p.text)}${p.t === undefined ? "" : ` (${pinTimeText(p.t)})`}`),
          ...said(n.id),
        ];
        if (about.length === 0) {
          row.push(ref);
          continue;
        }
        endRow();
        parts.push(`${ref}\n\n${about.join("\n")}`);
      } else if (n.type === "page") notes.push(`- [[${pageName(n.data.page)}]]`, ...said(n.id));
      else if (n.type === "memo" && n.data.look !== "emoji" && n.data.text.trim()) notes.push(`- ${flat(n.data.text)}`, ...said(n.id));
      else if (n.type === "frame") inner.push(`${"#".repeat(Math.min(4, depth))} ${frameName(flat(n.data.title))}`, ...section(n.id, depth + 1));
      else if (n.type !== "comment") notes.push(...said(n.id));
    }
    endRow();
    notes.push(...said(id));
    if (notes.length) parts.push(notes.join("\n"));
    return [...parts, ...inner];
  };
  return section(frame ?? null, 2).join("\n\n");
}
