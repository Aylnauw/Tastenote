import { newPinId, type Pin, samePins } from "../../store/pins";
import type { BoardNode, MediaData } from "../types";

// Pin edits on the board. A pin belongs to the card's md, so every card of the same file takes it.

export type NewPin = Omit<Pin, "id">;

type Media = Extract<BoardNode, { type: "media" }>;
const inPicture = (v: number) => Math.min(1, Math.max(0, v));

function change(nodes: BoardNode[], nodeId: string, f: (pins: Pin[]) => Pin[]): BoardNode[] {
  const card = nodes.find((n): n is Media => n.id === nodeId && n.type === "media" && !n.data.copying);
  if (!card) return nodes;
  const next = f(card.data.pins ?? []);
  if (samePins(next, card.data.pins)) return nodes;
  return nodes.map((n) => {
    if (n.type !== "media" || n.data.file !== card.data.file || n.data.copying) return n;
    const { pins: _old, ...data } = n.data;
    return { ...n, data: (next.length ? { ...data, pins: next } : data) as MediaData };
  });
}

/** A new pin on the card; none without words. `id` is null when nothing was added. */
export function addPin(nodes: BoardNode[], nodeId: string, pin: NewPin): { nodes: BoardNode[]; id: string | null } {
  const text = pin.text.trim();
  if (text === "") return { nodes, id: null };
  let id: string | null = null;
  const out = change(nodes, nodeId, (pins) => [...pins, { ...pin, text, id: (id = newPinId(pins)) }]);
  return { nodes: out, id: out === nodes ? null : id };
}

/** Changes one pin. Emptied words keep the old ones; a moved spot stays inside the picture. */
export function editPin(nodes: BoardNode[], nodeId: string, pinId: string, patch: Partial<NewPin>): BoardNode[] {
  return change(nodes, nodeId, (pins) =>
    pins.map((p) => {
      if (p.id !== pinId) return p;
      const next = { ...p, ...patch, text: patch.text?.trim() || p.text };
      if (next.x !== undefined) next.x = inPicture(next.x);
      if (next.y !== undefined) next.y = inPicture(next.y);
      return next;
    }),
  );
}

export function removePin(nodes: BoardNode[], nodeId: string, pinId: string): BoardNode[] {
  return change(nodes, nodeId, (pins) => pins.filter((p) => p.id !== pinId));
}

/** "0:02.4": where a video pin sits. */
export function pinTimeText(seconds: number): string {
  const tenths = Math.floor(seconds * 10 + 1e-6);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

type Size = { w: number; h: number };
/** Where a picture drawn with `object-fit: cover` sits in its box; the box itself while its size is unknown. A pin's x, y are shares of this. */
export function coverRect(box: Size, pic: Size | null): { x: number; y: number; w: number; h: number } {
  if (!pic || !(pic.w > 0 && pic.h > 0)) return { x: 0, y: 0, w: box.w, h: box.h };
  const k = Math.max(box.w / pic.w, box.h / pic.h);
  const [w, h] = [pic.w * k, pic.h * k];
  // A rounding sliver is not a cut.
  const snap = (v: number, to: number) => (Math.abs(v - to) < 1 ? to : v);
  return { x: snap((box.w - w) / 2, 0), y: snap((box.h - h) / 2, 0), w: snap(w, box.w), h: snap(h, box.h) };
}
