import { pageName } from "../store/wiki";
import type { Edge } from "@xyflow/react";
import { pinTimeText } from "./model/pins";
import { messagesOf } from "./model/thread";
import type { BoardNode, CommentData } from "./types";

/** The board as Markdown to paste elsewhere: references with their pins and earlier notes, then notes. */
export function boardMarkdown(name: string, nodes: BoardNode[], edges: Edge[] = []): string {
  const frames = new Map(nodes.flatMap((n) => (n.type === "frame" ? [[n.id, n.data.title]] : [])));
  const flat = (t: string) => t.trim().replace(/\n+/g, " ");
  const said = (d: CommentData, pad: string) => messagesOf(d).map((m) => `${pad}${m.id ? "  " : ""}- ${m.author}: ${flat(m.text)}`);
  // A comment on a card is listed under that card, so the notes say which reference they are about.
  const onCard = new Map<string, string[]>();
  for (const n of nodes) {
    if (n.type !== "comment" || !n.data.text.trim() || !n.parentId) continue;
    const host = nodes.find((h) => h.id === n.parentId);
    if (host?.type !== "media") continue;
    onCard.set(host.id, [...(onCard.get(host.id) ?? []), ...said(n.data, "  ")]);
  }
  const title = (id: string) => {
    const t = nodes.find((n) => n.id === id);
    if (!t) return undefined;
    if (t.type === "media") return t.data.name;
    if (t.type === "frame") return t.data.title;
    if (t.type === "page") return pageName(t.data.page);
    if (t.type === "memo" && t.data.text.trim()) return flat(t.data.text).slice(0, 40);
    return undefined;
  };
  const refs: string[] = [];
  const notes: string[] = [];
  for (const n of nodes) {
    if (n.type === "media" && !n.data.copying) {
      const bits = [n.data.name];
      const frame = n.parentId ? frames.get(n.parentId) : undefined;
      if (frame) bits.push(`in ${frame}`);
      let line = `- ${bits.join(" · ")}`;
      if (n.data.reason?.trim()) line += `\n  ${n.data.reason.trim().replace(/\n+/g, " ")}`;
      if (n.data.source) line += `\n  ${n.data.source}`;
      for (const p of n.data.pins ?? []) line += `\n  - ${p.kind === "steal" ? "Steal" : "Skip"}: ${flat(p.text)}${p.t === undefined ? "" : ` (${pinTimeText(p.t)})`}`;
      for (const c of onCard.get(n.id) ?? []) line += `\n${c}`;
      refs.push(line);
    } else if (n.type === "page") {
      const frame = n.parentId ? frames.get(n.parentId) : undefined;
      refs.push(`- [[${pageName(n.data.page)}]]${frame ? ` · in ${frame}` : ""}`);
    } else if (n.type === "memo" && n.data.look !== "emoji" && n.data.text.trim()) {
      const bits = [flat(n.data.text)];
      const frame = n.parentId ? frames.get(n.parentId) : undefined;
      if (frame) bits.push(`in ${frame}`);
      const linked = edges.flatMap((x) => (x.source === n.id ? [x.target] : x.target === n.id ? [x.source] : [])).map(title).filter(Boolean);
      if (linked.length) bits.push(`→ ${linked.join(", ")}`);
      notes.push(`- ${bits.join(" · ")}`);
    } else if (n.type === "comment" && n.data.text.trim() && !(n.parentId && onCard.get(n.parentId))) {
      notes.push(...said(n.data, ""));
    }
  }
  const out = [`# ${name}`];
  if (refs.length) out.push("", "## References", "", ...refs);
  if (notes.length) out.push("", "## Notes", "", ...notes);
  return `${out.join("\n")}\n`;
}
