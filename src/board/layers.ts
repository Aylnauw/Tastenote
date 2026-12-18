import type { Edge } from "@xyflow/react";
import type { IconName } from "./icons";
import type { BoardNode } from "./types";
import { pageName } from "../store/wiki";

/** A frame with no name (the app never leaves one, other programs may) still has something to be called. */
export const frameName = (title: string) => title.trim() || "Untitled frame";

export type LayerRow = {
  id: string;
  kind: "frame" | "media" | "memo" | "ink" | "comment" | "page" | "edge" | "inbox";
  icon: IconName;
  label: string;
  depth: number;
  parentId?: string;
  count?: number;
};

/** A row label split so its last 12 characters (the extension and what precedes it) stay visible: [head, tail]. */
export function splitTail(raw: string): [head: string, tail: string] {
  // One line: newlines and runs of whitespace (a memo's text) collapse to single spaces.
  const label = raw.replace(/\s+/g, " ").trim();
  // Only a file name keeps its end (the extension) whole; text (a memo, a comment, a link title) is cut at its end.
  if (!/\.[A-Za-z0-9]{1,5}$/.test(label)) return [label, ""];
  const chars = Array.from(label);
  return chars.length <= 12 ? ["", label] : [chars.slice(0, -12).join(""), chars.slice(-12).join("")];
}

/** The icon of each kind of card. */
export const MEDIA_ICON = { Video: "video", Image: "image", PSD: "file", AI: "file", Audio: "audio", Link: "link" } as const;

/** What an empty memo-like item is called in the tree and to a screen reader. */
const LOOK_NAME = { memo: "Memo", text: "Text", shape: "Shape", emoji: "Emoji" } as const;

/** A card's name for assistive tech: what it is, then how many pins it has. */
export function nodeAriaLabel(n: BoardNode): string {
  const mark = n.data.claude;
  return mark ? `${plainLabel(n)} (${mark.made ? "made" : "changed"} by Claude)` : plainLabel(n);
}

function plainLabel(n: BoardNode): string {
  switch (n.type) {
    case "media": {
      const d = n.data;
      const parts = [d.name, d.kind === "PSD" || d.kind === "AI" ? `${d.kind} file` : d.kind.toLowerCase()];
      if (d.pins?.length) parts.push(d.pins.length === 1 ? "1 pin" : `${d.pins.length} pins`);
      return parts.join(", ");
    }
    case "memo": {
      const kind = LOOK_NAME[n.data.look ?? "memo"];
      const text = n.data.text.replace(/\s+/g, " ").trim();
      return text ? `${kind}: ${text}` : kind;
    }
    case "frame":
      return `Frame: ${frameName(n.data.title)}`;
    case "page":
      return `Page: ${pageName(n.data.page)}`;
    case "ink":
      return "Drawing";
    case "comment": {
      const k = n.data.replies?.length ?? 0;
      return [`Comment by ${n.data.author}: ${n.data.text}`, ...(k ? [k === 1 ? "1 reply" : `${k} replies`] : []), ...(n.data.resolved ? ["resolved"] : [])].join(", ");
    }
  }
}

const sameRow = (a: LayerRow, b: LayerRow) =>
  a === b || (a.id === b.id && a.kind === b.kind && a.icon === b.icon && a.label === b.label && a.depth === b.depth && a.parentId === b.parentId && a.count === b.count);

/** `next`, or `was` where it says the same: a card that only moved leaves the list as it is. */
export function keepRows(was: LayerRow[], next: LayerRow[]): LayerRow[] {
  const old = new Map(was.map((r) => [r.id, r]));
  const rows = next.map((r) => {
    const o = old.get(r.id);
    return o && sameRow(o, r) ? o : r;
  });
  return rows.length === was.length && rows.every((r, i) => r === was[i]) ? was : rows;
}

export function nodeRow(n: BoardNode, depth: number): LayerRow {
  const parentId = n.parentId;
  switch (n.type) {
    case "frame":
      return { id: n.id, kind: "frame", icon: "frame", label: frameName(n.data.title), depth, parentId };
    case "media":
      return { id: n.id, kind: "media", icon: MEDIA_ICON[n.data.kind], label: n.data.name, depth, parentId };
    case "memo":
      return { id: n.id, kind: "memo", icon: n.data.look ?? "memo", label: n.data.text.trim() || LOOK_NAME[n.data.look ?? "memo"], depth, parentId };
    case "page":
      return { id: n.id, kind: "page", icon: "file", label: pageName(n.data.page), depth, parentId };
    case "ink":
      return { id: n.id, kind: "ink", icon: "pen", label: "Drawing", depth, parentId };
    case "comment":
      return { id: n.id, kind: "comment", icon: "comment", label: `${n.data.author}: ${n.data.text}`, depth, parentId };
  }
}

/** "Memo → Golden Hour, post 1": an arrow named by its two ends (each cut to 24 characters). */
export function edgeLabel(nodes: BoardNode[] | Map<string, BoardNode>, e: Edge): string {
  const name = (id: string) => {
    const n = nodes instanceof Map ? nodes.get(id) : nodes.find((x) => x.id === id);
    const l = n ? nodeRow(n, 0).label.replace(/\s+/g, " ").trim() : id;
    return l.length > 24 ? `${l.slice(0, 23)}…` : l;
  };
  return `${name(e.source)} → ${name(e.target)}`;
}

/** Rows under the board row: node order, children right below their parent, edges after their target, inbox last (none when empty). */
export function buildLayerTree(nodes: BoardNode[], edges: Edge[], inboxCount: number): LayerRow[] {
  const rows: LayerRow[] = [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kids = new Map<string | undefined, BoardNode[]>();
  for (const n of nodes) {
    const key = n.parentId && byId.has(n.parentId) ? n.parentId : undefined;
    const list = kids.get(key);
    if (list) list.push(n);
    else kids.set(key, [n]);
  }
  const into = new Map<string, Edge[]>();
  for (const e of edges) into.set(e.target, [...(into.get(e.target) ?? []), e]);
  const pushNode = (n: BoardNode, depth: number, trail: Set<string>) => {
    if (trail.has(n.id)) return;
    rows.push(nodeRow(n, depth));
    for (const e of into.get(n.id) ?? []) {
      // Named by its ends, so two arrows in the list can be told apart.
      rows.push({ id: e.id, kind: "edge", icon: "connector", label: edgeLabel(byId, e), depth, parentId: n.parentId });
    }
    const next = new Set(trail).add(n.id);
    for (const c of kids.get(n.id) ?? []) pushNode(c, depth + 1, next);
  };
  for (const n of kids.get(undefined) ?? []) pushNode(n, 1, new Set());
  if (inboxCount > 0) rows.push({ id: "inbox", kind: "inbox", icon: "inbox", label: "Inbox", depth: 1, count: inboxCount });
  return rows;
}

export function visibleRows(
  rows: LayerRow[],
  collapsed: Set<string>,
  selectedIds: string[],
  prevSelectedIds: string[],
): { rows: LayerRow[]; collapsed: Set<string> } {
  const byId = new Map(rows.map((r) => [r.id, r]));
  // Only rows selected since the last selection expand their ancestors, so a manual collapse sticks.
  const prev = new Set(prevSelectedIds);
  const selected = new Set(selectedIds.filter((id) => !prev.has(id)));
  let next = collapsed;
  for (const r of rows) {
    if (!selected.has(r.id)) continue;
    const seen = new Set<string>([r.id]);
    for (let p = r.parentId; p && !seen.has(p); p = byId.get(p)?.parentId) {
      seen.add(p);
      if (next.has(p)) {
        if (next === collapsed) next = new Set(collapsed);
        next.delete(p);
      }
    }
  }
  const hidden = (r: LayerRow) => {
    const seen = new Set<string>([r.id]);
    for (let p = r.parentId; p && !seen.has(p); p = byId.get(p)?.parentId) {
      seen.add(p);
      if (next.has(p)) return true;
    }
    return false;
  };
  return { rows: rows.filter((r) => !hidden(r)), collapsed: next };
}
