import type { Edge, Node } from "@xyflow/react";
import { nodeRow } from "./layers";
import type { BoardNode, MediaData } from "./types";
import { kindOf } from "../ingest/rules";
import { pageName } from "../store/wiki";
import { fpsText, lengthText } from "../video/playback";

export function boardSummary(nodes: BoardNode[]): { cards: number; pins: number } {
  const media = nodes.filter((n): n is Node<MediaData, "media"> => n.type === "media");
  return { cards: media.length, pins: media.reduce((sum, n) => sum + (n.data.copying ? 0 : (n.data.pins?.length ?? 0)), 0) };
}

/** "56 KB" (whole KB) or "1.2 MB" (one decimal); 1 KB = 1000 bytes, as Finder shows sizes. */
export function formatBytes(bytes: number): string {
  if (bytes < 999_500) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/**
 * The card's picture is the original itself (an image, or a demo seed whose file is an image), so
 * its loaded size is the source's. Video, PSD and AI cards show a Quick Look preview instead.
 */
export function showsOriginal(d: Pick<MediaData, "kind" | "file">): boolean {
  return !(d.kind === "Video" || d.kind === "PSD" || d.kind === "AI" || d.kind === "Audio") || kindOf(d.file) === "Image";
}

const pixels = (d: MediaData) => (d.px && d.kind !== "Link" ? `${d.px.w}×${d.px.h}` : null);

/** Inspector rows for what is known about a card: pixel size, file size, date added. */
export function mediaFacts(d: MediaData): [string, string][] {
  const out: [string, string][] = [];
  const px = pixels(d);
  if (px) out.push(["Size", px]);
  if (d.kind === "Audio" && d.duration) out.push(["Length", lengthText(d.duration)]);
  if (d.kind === "Video" && d.video) out.push(["Length", lengthText(d.video.duration)], ["fps", fpsText(d.video)]);
  if (d.bytes) out.push(["File", formatBytes(d.bytes)]);
  if (d.added) out.push(["Added", d.added]);
  return out;
}

/** A link card's title: its source as "domain/path" (no scheme, "www.", query, hash or trailing "/"); the name without a source. */
export function linkTitle(d: MediaData): string {
  const s = d.source?.trim();
  if (!s) return d.name;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    let path = u.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // A malformed escape stays as written.
    }
    return (u.hostname.replace(/^www\./, "") + path).replace(/\/+$/, "");
  } catch {
    return s;
  }
}

/** Card caption after the name: "<kind> · <pixels>"; a link: just "Link" (its domain is in the title). */
export function captionMeta(d: MediaData): string {
  const extra = d.kind === "Link" ? null : pixels(d);
  return extra ? `${d.kind} · ${extra}` : d.kind;
}

export type InspectorView =
  | { kind: "card"; node: Node<MediaData> }
  /** `node` is set for items whose style can be changed (memo, text, shape, pen stroke). */
  | { kind: "item"; label: string; type: string; node?: BoardNode }
  | { kind: "many"; ids: string[] }
  | { kind: "summary"; cards: number; pins: number };

export function inspectorView(nodes: BoardNode[], edges: Edge[], selectedIds: string[]): InspectorView {
  if (selectedIds.length === 1) {
    const n = nodes.find((x) => x.id === selectedIds[0]);
    if (n?.type === "media") return { kind: "card", node: n };
    if (n?.type === "memo") return { kind: "item", type: n.data.look === "text" ? "Text" : n.data.look === "shape" ? "Shape" : n.data.look === "emoji" ? "Emoji" : "Memo", label: n.data.text, ...(n.data.look === "emoji" ? {} : { node: n }) };
    if (n?.type === "page") return { kind: "item", type: "Page", label: `${pageName(n.data.page)}.md` };
    if (n?.type === "frame") return { kind: "item", type: "Frame", label: n.data.title };
    if (n?.type === "ink") return { kind: "item", type: "Drawing", label: "Pen stroke", node: n };
    if (n?.type === "comment") return { kind: "item", type: "Comment", label: `${n.data.author}: ${n.data.text}` };
  }
  const e = selectedIds.length === 1 ? edges.find((x) => x.id === selectedIds[0]) : undefined;
  if (e) {
    const name = (id: string) => {
      const n = nodes.find((x) => x.id === id);
      return n ? nodeRow(n, 0).label : id;
    };
    return { kind: "item", type: "Connector", label: `${name(e.source)} → ${name(e.target)}` };
  }
  if (selectedIds.length > 1) {
    const ids = selectedIds.filter((id) => nodes.some((n) => n.id === id));
    // One card with an arrow selected still reads as a selection.
    if (ids.length > 1 || nodes.some((n) => ids.includes(n.id) && n.type === "media")) return { kind: "many", ids };
  }
  // Arrows alone.
  if (selectedIds.length > 1 && selectedIds.every((id) => edges.some((e) => e.id === id))) return { kind: "many", ids: selectedIds };
  return { kind: "summary", ...boardSummary(nodes) };
}
