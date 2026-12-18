import { randomBytes } from "node:crypto";
import type { Edge } from "@xyflow/react";
import { sideToward } from "../../src/board/geometry.js";
import { setStyle } from "../../src/board/model/edit.js";
import { adoptInto, ancestorIds, reparent, sortParentsFirst } from "../../src/board/model/frames.js";
import { nodeRect, type Rect } from "../../src/board/model/rects.js";
import { type BoardNode, INK_COLORS, type MediaData, MEMO_COLORS } from "../../src/board/types.js";
import { type ChangeRecord, changedByUser, type ClaudeMark, userHangsOn } from "../../src/store/changes.js";
import { toFiles } from "../../src/store/format.js";
import { type BoardState, viewOf } from "../../src/store/live.js";
import { liftOrphans, type Raw, type RawBoard, same, unitsOf } from "../../src/store/merge.js";
import { noteSize, shapeSize, textSize } from "./measure.js";
import { RefsError } from "./refs.js";
import type { AddItem, UpdateItem } from "./schema.js";

// What the write tools do to a board, on the app's own model of it. Nothing here touches the disk.

const GAP = 24;
/** Room for an arrow between two items: in less, its elbow folds over itself. */
const ARROW_GAP = 96;
const PAD = 24;
/** What a page card takes up (src/board/model/rects.ts); the app fits its height to the summary. */
const PAGE_SIZE = { w: 232, h: 112 };
const bad = (i: number, message: string) => new RefsError(`items[${i}]: ${message}`);

/** The item as board.json holds it. */
export const fileItems = (s: BoardState): Map<string, Raw> => {
  const { board } = toFiles(s.nodes, s.edges);
  return new Map([...board.nodes, ...board.edges].map((x) => [x.id, x as unknown as Raw]));
};

/** Never reused and never one the app would pick itself ("memo-3"). */
function newId(prefix: string, used: Set<string>): string {
  for (;;) {
    const id = `${prefix}-c${randomBytes(4).toString("hex")}`;
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

/** The file behind an added card, ready to be shown: its name in the board folder and its shape. */
export type AddedFile = { file: string; kind: MediaData["kind"]; ar: number; mdText?: string };
export type Placed = { ref?: string; id: string; type: AddItem["type"]; x?: number; y?: number; w?: number; h?: number; frame?: string; file?: string; page?: string };

/**
 * Adds the items in order. `file(i)`: what stands behind items[i] (a file or link card). A place
 * given by x,y is the top left corner on the canvas; an item without one goes beside `beside`, into
 * `frame`, or into the free room right of everything.
 */
export function addItems(s: BoardState, items: AddItem[], mark: ClaudeMark, today: string, file: (i: number) => AddedFile): { state: BoardState; placed: Placed[] } {
  let nodes = s.nodes;
  let edges = s.edges;
  const used = new Set([...nodes, ...edges].map((x) => x.id));
  const refs = new Map<string, string>();
  items.forEach((it, i) => {
    if (it.ref === undefined) return;
    if (refs.has(it.ref) || used.has(it.ref)) throw bad(i, `ref "${it.ref}" is already taken`);
    refs.set(it.ref, "");
  });
  const find = (i: number, key: string, name: string): BoardNode => {
    const id = refs.get(name) ?? name;
    const n = nodes.find((x) => x.id === id);
    if (n) return n;
    throw bad(i, refs.has(name) ? `${key} "${name}" comes later in this call; put it first` : `${key} "${name}" is not on this board`);
  };
  // nodeRect looks up parents in a map it builds each time; here every place is needed over and over.
  let cache: { of: BoardNode[]; rects: Map<string, Rect> } | null = null;
  const rects = (): Map<string, Rect> => {
    if (cache?.of !== nodes) cache = { of: nodes, rects: allRects(nodes) };
    return cache.rects;
  };
  const rect = (id: string) => rects().get(id)!;
  /** Frames of this call without a size of their own grow around what is put in them. */
  const open = new Set<string>();

  /** What is in the way at `r`, GAP around it included: anything but comments and the frames it is meant to be in. */
  const inTheWay = (r: Rect, inFrame: string | null): Rect | undefined => {
    const around = inFrame ? new Set([inFrame, ...ancestorIds(nodes, inFrame)]) : new Set<string>();
    const box = grown(r, GAP - 1);
    const all = rects();
    const hit = nodes.find((n) => n.type !== "comment" && overlaps(box, all.get(n.id)!) && !around.has(n.id));
    return hit && all.get(hit.id);
  };

  const inFrame = (i: number, f: BoardNode, size: { w: number; h: number }): Rect => {
    const fr = rect(f.id);
    const right = open.has(f.id) ? fr.x + Math.max(fr.w, size.w + 2 * PAD) : fr.x + fr.w;
    const limit = open.has(f.id) ? Infinity : fr.y + fr.h - size.h - PAD;
    for (let y = fr.y + PAD; y <= limit; ) {
      // Along the row, past each thing in the way; then down past the first of them to end.
      let next = Infinity;
      for (let x = fr.x + PAD; x + size.w + PAD <= right; ) {
        const hit = inTheWay({ x, y, ...size }, f.id);
        if (!hit) return { x, y, ...size };
        next = Math.min(next, hit.y + hit.h + GAP);
        x = hit.x + hit.w + GAP;
      }
      if (next === Infinity) break;
      y = next;
    }
    throw bad(i, `no room left in frame ${f.id}; give x and y, or make the frame bigger first`);
  };

  const beside = (i: number, target: BoardNode, side: "right" | "left" | "above" | "below", size: { w: number; h: number }): Rect => {
    const t = rect(target.id);
    const names = (id: string | undefined) => id !== undefined && (id === items[i].ref || (refs.get(id) ?? id) === target.id);
    const gap = items.some((a) => a.type === "arrow" && names(a.from) && names(a.to)) ? ARROW_GAP : GAP;
    let x = side === "right" ? t.x + t.w + gap : side === "left" ? t.x - gap - size.w : t.x;
    let y = side === "below" ? t.y + t.h + gap : side === "above" ? t.y - gap - size.h : t.y;
    const parent = target.type === "frame" ? null : (target.parentId ?? null);
    // Each thing in the way is passed once, so this ends.
    for (;;) {
      const hit = inTheWay({ x, y, ...size }, parent);
      if (!hit) break;
      if (side === "right") x = hit.x + hit.w + GAP;
      else if (side === "left") x = hit.x - GAP - size.w;
      else if (side === "below") y = hit.y + hit.h + GAP;
      else y = hit.y - GAP - size.h;
    }
    if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6) throw bad(i, `no room ${side} of "${target.id}"; give x and y`);
    return { x, y, ...size };
  };

  /** Free room: columns to the right of everything that was there before this call. */
  let column: { x: number; top: number; y: number; w: number } | null = null;
  const anywhere = (size: { w: number; h: number }): Rect => {
    if (!column) {
      const all = nodes.map((n) => rect(n.id));
      const x = all.length ? Math.max(...all.map((r) => r.x + r.w)) + 2 * GAP : 0;
      const top = all.length ? Math.min(...all.map((r) => r.y)) : 0;
      column = { x, top, y: top, w: 0 };
    }
    for (;;) {
      if (column.y > column.top && column.y + size.h > column.top + 900) column = { x: column.x + column.w + GAP, top: column.top, y: column.top, w: 0 };
      const r = { x: column.x, y: column.y, ...size };
      const hit = inTheWay(r, null);
      if (!hit) {
        column.y += size.h + GAP;
        column.w = Math.max(column.w, size.w);
        return r;
      }
      column.y = hit.y + hit.h + GAP;
    }
  };

  /** Where the item goes and the frame it was asked to be in. */
  const place = (i: number, it: Exclude<AddItem, { type: "arrow" }>, size: { w: number; h: number }): { r: Rect; frame: string | null } => {
    const f = it.frame === undefined ? null : find(i, "frame", it.frame);
    if (f && f.type !== "frame") throw bad(i, `frame "${it.frame}" is not a frame`);
    if (it.x !== undefined && it.y !== undefined) return { r: { x: it.x, y: it.y, ...size }, frame: f?.id ?? null };
    if (it.beside !== undefined) return { r: beside(i, find(i, "beside", it.beside), it.side ?? "right", size), frame: f?.id ?? null };
    return { r: f ? inFrame(i, f, size) : anywhere(size), frame: f?.id ?? null };
  };

  const put = (i: number, node: BoardNode, frame: string | null) => {
    nodes = [...nodes, node];
    if (!frame) {
      nodes = reparent(nodes, node.id);
      return;
    }
    const [r, fr] = [rect(node.id), rect(frame)];
    if (open.has(frame)) {
      const [w, h] = [Math.max(fr.w, r.x + r.w + PAD - fr.x), Math.max(fr.h, r.y + r.h + PAD - fr.y)];
      nodes = nodes.map((n) => (n.id === frame ? ({ ...n, width: w, height: h } as BoardNode) : n));
    }
    intoFrame(i, node.id, frame);
  };
  const intoFrame = (i: number, id: string, frame: string) => {
    nodes = moveInto(nodes, id, frame);
    const [r, fr] = [rect(id), rect(frame)];
    const [cx, cy] = [r.x + r.w / 2, r.y + r.h / 2];
    if (cx < fr.x || cx > fr.x + fr.w || cy < fr.y || cy > fr.y + fr.h) throw bad(i, `that place is outside frame ${frame}`);
  };

  const ids: string[] = [];
  items.forEach((it, i) => {
    let id: string;
    if (it.type === "arrow") {
      const [a, b] = [find(i, "from", it.from), find(i, "to", it.to)];
      if (a.id === b.id) throw bad(i, "an arrow needs two different items");
      if (a.type === "comment" || b.type === "comment") throw bad(i, "an arrow cannot join a comment");
      if (edges.some((e) => (e.source === a.id && e.target === b.id) || (e.source === b.id && e.target === a.id))) throw bad(i, `${a.id} and ${b.id} are already joined`);
      id = newId("e", used);
      const mid = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
      const [ra, rb] = [rect(a.id), rect(b.id)];
      edges = [...edges, { id, type: "elbow", source: a.id, target: b.id, sourceHandle: sideToward(ra, mid(rb)), targetHandle: sideToward(rb, mid(ra)), data: { claude: mark } } as Edge];
    } else {
      let node: BoardNode;
      const at = { position: { x: 0, y: 0 } };
      if (it.type === "file" || it.type === "link") {
        const f = file(i);
        const tw = f.ar > 1 ? Math.round(280 / f.ar) : 280;
        id = newId("media", used);
        node = {
          ...at, id, type: "media",
          data: { kind: f.kind, name: f.file, file: f.file, src: "", tw, ar: f.ar, verdict: null, added: today, ...(it.type === "link" ? { source: it.url } : it.source ? { source: it.source } : {}), ...(f.mdText === undefined ? {} : { mdText: f.mdText }), claude: mark },
        };
      } else if (it.type === "page") {
        id = newId("page", used);
        node = { ...at, id, type: "page", data: { page: it.page, claude: mark } };
      } else if (it.type === "frame") {
        id = newId("frame", used);
        if (it.w === undefined && it.h === undefined) open.add(id);
        node = { ...at, id, type: "frame", width: it.w ?? 480, height: it.h ?? 320, data: { title: it.title, claude: mark } };
      } else {
        id = newId("memo", used);
        const auto = it.type === "note" ? noteSize(it.text, it.w) : it.type === "text" ? textSize(it.text, it.size, it.w) : shapeSize(it.text, it.w);
        const base = { text: it.text, author: "Claude", claude: mark };
        node = { ...at, id, type: "memo", width: auto.w, height: it.h ?? auto.h, data: it.type === "note" ? (it.color && it.color !== "blue" ? { ...base, color: it.color } : base) : { ...base, look: it.type } };
        if (it.type !== "note") {
          node = setStyle([node], id, { ink: it.color, ...(it.type === "text" ? { size: it.size } : { width: it.line, form: it.form, fill: it.fill }) })[0];
        }
      }
      const size = node.type === "media" ? { w: node.data.tw, h: Math.round(node.data.tw * node.data.ar) } : node.type === "page" ? PAGE_SIZE : { w: node.width!, h: node.height! };
      const { r, frame } = place(i, it, size);
      put(i, { ...node, position: { x: r.x, y: r.y } }, frame);
      // A frame drawn at a given place takes in what lies inside it, as in the app.
      if (it.type === "frame" && it.x !== undefined && !open.has(id)) nodes = adoptInto(nodes, id);
    }
    if (it.ref !== undefined) refs.set(it.ref, id);
    ids.push(id);
  });

  const state = { nodes: sortParentsFirst(nodes), edges };
  const all = allRects(state.nodes);
  return { state, placed: ids.map((id, i) => ({ ...(items[i].ref === undefined ? {} : { ref: items[i].ref }), ...describe(state, all, id, items[i].type) })) };
}

function allRects(nodes: BoardNode[]): Map<string, Rect> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, Rect>();
  for (const n of nodes) {
    // Only the node and what it lies in, so each lookup stays small.
    const chain: BoardNode[] = [];
    for (let p: BoardNode | undefined = n; p && !chain.includes(p); p = p.parentId ? byId.get(p.parentId) : undefined) chain.push(p);
    out.set(n.id, nodeRect(chain, n.id));
  }
  return out;
}

/** Moves a node into a frame (null: onto the canvas) at the same place. */
function moveInto(nodes: BoardNode[], id: string, frame: string | null): BoardNode[] {
  const r = nodeRect(nodes, id);
  const o = frame ? nodeRect(nodes, frame) : { x: 0, y: 0 };
  return sortParentsFirst(
    nodes.map((n) => {
      if (n.id !== id) return n;
      const { parentId: _p, ...rest } = n;
      return { ...rest, ...(frame ? { parentId: frame } : {}), position: { x: r.x - o.x, y: r.y - o.y } } as BoardNode;
    }),
  );
}

function describe(s: BoardState, all: Map<string, Rect>, id: string, type: AddItem["type"]): Placed {
  const n = s.nodes.find((x) => x.id === id);
  if (!n) return { id, type };
  const { x, y, w, h } = all.get(id)!;
  const round = (v: number) => Math.round(v * 10) / 10;
  return { id, type, x: round(x), y: round(y), w: round(w), h: round(h), ...(n.parentId ? { frame: n.parentId } : {}), ...(n.type === "media" ? { file: n.data.file } : n.type === "page" ? { page: n.data.page } : {}) };
}

// ---------- update ----------

export type KeptField = { id: string; field: string; now: unknown };
const FIELD_OF: Record<string, string> = { place: "position", size: "size", tw: "size", "data.text": "text", "data.title": "title", "data.color": "color", "data.ink": "color", "data.size": "textSize", "data.width": "line" };

/**
 * Changes the named fields. `seen`: the items as Claude last read them; a field the user changed
 * since then stays as it is and is named in `kept`, with what it holds now.
 */
export function updateItems(s: BoardState, items: UpdateItem[], mark: ClaudeMark, seen: Map<string, Raw>): { state: BoardState; kept: KeptField[]; updated: string[]; told: { id: string; unit: string }[] } {
  let nodes = s.nodes;
  const told: { id: string; unit: string }[] = [];
  const kept: KeptField[] = [];
  const updated: string[] = [];
  const now = fileItems(s);
  const ids = new Set<string>();
  items.forEach((it, i) => {
    const n = s.nodes.find((x) => x.id === it.id);
    if (!n) throw bad(i, s.edges.some((e) => e.id === it.id) ? "an arrow cannot be changed; remove it and add another" : `"${it.id}" is not on this board`);
    if (ids.has(it.id)) throw bad(i, `"${it.id}" is named twice`);
    ids.add(it.id);
    if (n.type === "comment") throw bad(i, "a comment cannot be changed; undo_change takes back one of your own");
    const was = seen.get(it.id);
    if (!was) throw bad(i, `"${it.id}" is new since you last read this board; call get_board first`);
    const look = n.type === "memo" ? (n.data.look ?? "note") : n.type;
    const only = (ok: boolean, field: string) => {
      if (!ok) throw bad(i, `${field} cannot be set on ${n.type === "media" ? "a card" : look === "ink" ? "a pen stroke" : `a ${look}`}`);
    };
    if (it.text !== undefined) only(n.type === "memo", "text");
    if (it.title !== undefined) only(n.type === "frame", "title");
    if (it.w !== undefined || it.h !== undefined) only(n.type !== "page", "size");
    if (it.h !== undefined) only(n.type !== "media", "h (a card keeps its shape; set w)");
    if (it.textSize !== undefined) only(look === "text", "textSize");
    if (it.line !== undefined) only(look === "shape" || look === "ink", "line");
    if (it.color !== undefined) {
      only(look === "note" || look === "text" || look === "shape" || look === "ink", "color");
      const custom = /^#[0-9A-F]{6}$/.test(it.color);
      if (look === "note" && !custom && !(MEMO_COLORS as readonly string[]).includes(it.color)) throw bad(i, `a note is ${MEMO_COLORS.join(", ")}`);
      if (look !== "note" && !custom && !(INK_COLORS as readonly string[]).includes(it.color)) throw bad(i, `text, a shape or a stroke is ${INK_COLORS.join(", ")}`);
    }

    const [a, b] = [unitsOf(was), unitsOf(now.get(it.id)!)];
    /** False when the user changed that part since Claude read it: theirs stays. */
    const free = (unit: string): boolean => {
      if (same(a.get(unit), b.get(unit))) return true;
      const field = FIELD_OF[unit] ?? unit;
      told.push({ id: it.id, unit });
      if (kept.some((k) => k.id === it.id && k.field === field)) return false;
      const r = nodeRect(s.nodes, it.id);
      const value = unit === "place" ? { x: r.x, y: r.y, frame: n.parentId ?? null } : unit === "size" || unit === "tw" ? { w: r.w, h: r.h } : (Object.values(b.get(unit) ?? {})[0] ?? null);
      kept.push({ id: it.id, field, now: value });
      return false;
    };
    const before = nodes;
    const set = (f: (n: BoardNode) => BoardNode) => { nodes = nodes.map((x) => (x.id === it.id ? f(x) : x)); };
    const data = (patch: object) => set((x) => ({ ...x, data: { ...x.data, ...patch } }) as BoardNode);

    if (it.text !== undefined && free("data.text")) data({ text: it.text });
    if (it.title !== undefined && free("data.title")) data({ title: it.title });
    if (it.color !== undefined && free(look === "note" ? "data.color" : "data.ink")) {
      if (look === "note") set((x) => { const { color: _c, ...d } = x.data as { color?: string }; return { ...x, data: it.color === "blue" ? d : { ...d, color: it.color } } as BoardNode; });
      else nodes = setStyle(nodes, it.id, { ink: it.color as never });
    }
    if (it.textSize !== undefined && free("data.size")) nodes = setStyle(nodes, it.id, { size: it.textSize });
    if (it.line !== undefined && free("data.width")) nodes = setStyle(nodes, it.id, { width: it.line });
    if (it.w !== undefined || it.h !== undefined) {
      if (n.type === "media") { if (free("tw")) data({ tw: it.w }); }
      else if (free("size")) set((x) => ({ ...x, width: it.w ?? x.width, height: it.h ?? x.height }) as BoardNode);
    }
    if ((it.x !== undefined || it.y !== undefined || it.frame !== undefined) && free("place")) {
      if (it.x !== undefined || it.y !== undefined) {
        const r = nodeRect(nodes, it.id);
        const [dx, dy] = [(it.x ?? r.x) - r.x, (it.y ?? r.y) - r.y];
        set((x) => ({ ...x, position: { x: x.position.x + dx, y: x.position.y + dy } }) as BoardNode);
      }
      if (it.frame === undefined) nodes = reparent(nodes, it.id);
      else if (it.frame === null) nodes = moveInto(nodes, it.id, null);
      else {
        const f = nodes.find((x) => x.id === it.frame);
        if (f?.type !== "frame") throw bad(i, `frame "${it.frame}" is not a frame on this board`);
        if (f.id === it.id || ancestorIds(nodes, f.id).includes(it.id)) throw bad(i, "a frame cannot go into itself");
        nodes = moveInto(nodes, it.id, f.id);
        const [r, fr] = [nodeRect(nodes, it.id), nodeRect(nodes, f.id)];
        const [cx, cy] = [r.x + r.w / 2, r.y + r.h / 2];
        if (cx < fr.x || cx > fr.x + fr.w || cy < fr.y || cy > fr.y + fr.h) throw bad(i, `its place is outside frame ${f.id}; give x and y inside it`);
      }
    }
    if (nodes === before || same(fileItems({ nodes, edges: [] }).get(it.id), now.get(it.id))) return;
    updated.push(it.id);
    data({ claude: { ...(n.data.claude?.made ? { made: true } : {}), change: mark.change, at: mark.at } });
  });
  return { state: { nodes, edges: s.edges }, kept, updated, told };
}

// ---------- remove ----------

/** The board without the items, all of which Claude must have made and nobody else built on. The user's items in a removed frame stay where they are. */
export function removeItems(s: BoardState, ids: string[], changes: ChangeRecord[], judged: ReadonlySet<string>): BoardState {
  const file = toFiles(s.nodes, s.edges).board as unknown as RawBoard;
  const all = new Map([...file.nodes, ...file.edges].map((x) => [(x as Raw).id as string, x as Raw]));
  const going = new Set(ids);
  for (const id of going) {
    const item = all.get(id);
    if (!item) throw new RefsError(`"${id}" is not on this board`);
    if ((item.claude as ClaudeMark | undefined)?.made !== true) throw new RefsError(`"${id}" is the user's; only items you made can be removed`);
    if (item.type === "comment") throw new RefsError(`"${id}" is a comment; undo_change takes back one of your own`);
    if (judged.has(id)) throw new RefsError(`the user has given "${id}" a pin, verdict, reason or note, so it stays`);
    if (!changes.some((c) => c.items.some((e) => e.id === id && e.before === null))) throw new RefsError(`the record of making "${id}" is no longer kept, so nobody can tell whether the user has written in it; it stays`);
    if (changedByUser(item, changes)) throw new RefsError(`the user has written in "${id}" since you made it, so it stays`);
    if (!("source" in item) && userHangsOn(file, item)) throw new RefsError(`"${id}" holds the user's arrow or comment, so it stays`);
  }
  const nodes = liftOrphans(file.nodes.filter((n) => !going.has((n as Raw).id as string)), (id) => all.get(id));
  const edges = file.edges.filter((e) => !going.has((e as Raw).id as string) && !going.has((e as Raw).source as string) && !going.has((e as Raw).target as string));
  const left = viewOf({ ...file, nodes, edges });
  return fromView(left!, s);
}

/** A BoardFile as state, for a caller that only writes it again. */
function fromView(b: NonNullable<ReturnType<typeof viewOf>>, s: BoardState): BoardState {
  const old = new Map(s.nodes.map((n) => [n.id, n]));
  const edges = new Map(s.edges.map((e) => [e.id, e]));
  return {
    nodes: b.nodes.map((n) => {
      const { parentId: _p, ...rest } = old.get(n.id)!;
      return { ...rest, position: n.position, ...(n.parentId ? { parentId: n.parentId } : {}) } as BoardNode;
    }),
    edges: b.edges.map((e) => edges.get(e.id)!),
  };
}
