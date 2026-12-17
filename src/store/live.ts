import type { Edge } from "@xyflow/react";
import { nodeRect } from "../board/model/rects";
import { sortParentsFirst } from "../board/model/frames";
import type { BoardNode } from "../board/types";
import { type BoardFile, fromFiles, toFiles } from "./format";
import { mergeBoard, type Raw, type RawBoard, same, unitsOf, withUnit } from "./merge";

// Taking changes made on disk by someone else (the MCP server, a hand edit) into the open board.

export type BoardState = { nodes: BoardNode[]; edges: Edge[] };
/** Cards for a board file, with the folder's md values and URLs (fromFiles). */
export type Build = (board: BoardFile) => BoardState;
/** What the user is working on right now and must not change under them: a unit of an item (see unitsOf), or "removed". */
export type Holds = (id: string, unit: string) => boolean;

const raw = (b: BoardFile) => b as unknown as RawBoard;
const index = (list: readonly { id: string }[]) => new Map(list.map((x) => [x.id, x as unknown as Raw]));

/** A board.json as the app would write it (what it cannot read is left out); null when it is broken. */
export function viewOf(board: unknown): BoardFile | null {
  const r = fromFiles({ board, md: new Map(), files: new Set(), fileUrl: () => "" });
  return r.broken ? null : toFiles(r.nodes, r.edges).board;
}

/** `to` with every held unit put back as `from` has it, and held items that `to` lost put back whole. */
function keepHeld(to: BoardFile, from: BoardFile, hold: Holds): BoardFile {
  const was = index(from.nodes);
  const there = new Set(to.nodes.map((n) => n.id));
  const nodes = to.nodes.map((n) => {
    const w = was.get(n.id);
    if (!w) return n;
    let out = n as unknown as Raw;
    const [a, b] = [unitsOf(out), unitsOf(w)];
    for (const unit of new Set([...a.keys(), ...b.keys()])) {
      if (hold(n.id, unit) && !same(a.get(unit), b.get(unit))) out = withUnit(out, unit, b.get(unit) ?? null);
    }
    return out as unknown as BoardFile["nodes"][number];
  });
  return { ...to, nodes: [...nodes, ...from.nodes.filter((n) => !there.has(n.id) && hold(n.id, "removed"))] };
}

/**
 * The base for the next merge once `disk` was taken in: what is on disk, except held units, which
 * stay as they were so the next merge looks at them again.
 */
export const nextBase = (base: BoardFile, disk: BoardFile, hold?: Holds): BoardFile => (hold ? keepHeld(disk, base, hold) : disk);

/** `base`: the board both sides started from. `disk`: board.json now (viewOf). The user's unsaved changes win. */
export function integrate(state: BoardState, base: BoardFile, disk: BoardFile, build: Build, hold?: Holds): BoardState {
  const ours = toFiles(state.nodes, state.edges).board;
  const merged = mergeBoard(raw(base), raw(ours), raw(disk)).board as unknown as BoardFile;
  return show(state, ours, hold ? keepHeld(merged, ours, hold) : merged, build);
}

/** The state that shows `target`, keeping every node and arrow that already does, and all that is never saved. */
function show(state: BoardState, ours: BoardFile, target: BoardFile, build: Build): BoardState {
  if (same(ours, target)) return state;
  const built = build(target);
  const [now, want, cur] = [index(ours.nodes), index(target.nodes), new Map(state.nodes.map((n) => [n.id, n]))];
  let nodes = built.nodes.map((n): BoardNode => {
    const c = cur.get(n.id);
    if (!c || c.type !== n.type) return n;
    if (!same(now.get(n.id), want.get(n.id))) return patch(c, n);
    return n.type === "frame" && c.zIndex !== n.zIndex ? { ...c, zIndex: n.zIndex } : c;
  });
  // Cards still being copied are in no file yet.
  const copying = state.nodes.filter((n) => n.type === "media" && n.data.copying);
  if (copying.length > 0) {
    const here = new Set(nodes.map((n) => n.id));
    nodes = sortParentsFirst([...nodes, ...copying.map((n) => (n.parentId && !here.has(n.parentId) ? unparent(state.nodes, n) : n))]);
  }
  const isCopying = new Set(copying.map((n) => n.id));
  const [eNow, eWant, eCur] = [index(ours.edges), index(target.edges), new Map(state.edges.map((e) => [e.id, e]))];
  const edges = built.edges.map((e) => {
    const c = eCur.get(e.id);
    if (!c) return e;
    if (same(eNow.get(e.id), eWant.get(e.id))) return c;
    // `e` has no data when its style was taken away: the old style must not stay.
    const { data: _old, ...rest } = c;
    return { ...rest, ...e };
  });
  edges.push(...state.edges.filter((e) => isCopying.has(e.source) || isCopying.has(e.target)));
  return { nodes: sameItems(state.nodes, nodes), edges: sameItems(state.edges, edges) };
}

const sameItems = <T,>(old: T[], next: T[]): T[] => (old.length === next.length && old.every((x, i) => x === next[i]) ? old : next);

function unparent(nodes: BoardNode[], n: BoardNode): BoardNode {
  const { x, y } = nodeRect(nodes, n.id);
  const { parentId: _p, ...rest } = n;
  return { ...rest, position: { x, y } } as BoardNode;
}

/** `cur` with what is saved taken from `next`; selection, drag, measuring and md values stay. */
function patch(cur: BoardNode, next: BoardNode): BoardNode {
  const out = { ...cur, position: same(cur.position, next.position) ? cur.position : next.position } as BoardNode;
  for (const k of ["width", "height", "parentId", "zIndex"] as const) {
    if (next[k] === undefined) delete out[k];
    else (out as Raw)[k] = next[k];
  }
  // Until it is measured again, the new size counts (nodeRect reads `measured` first).
  if (out.measured && next.width !== undefined && next.height !== undefined) out.measured = { width: next.width, height: next.height };
  if (cur.type === "media" && next.type === "media" && out.type === "media") {
    if (cur.data.file !== next.data.file) return { ...out, data: next.data };
    const { thumb: _t, frame: _f, live: _l, whole: _w, claude: _c, ...data } = cur.data;
    if (data.tw !== next.data.tw || data.ar !== next.data.ar) delete data.fit;
    out.data = { ...data, tw: next.data.tw, ar: next.data.ar };
    if (next.data.frame) out.data.frame = next.data.frame;
    if (next.data.live) out.data.live = true;
    if (next.data.whole) out.data.whole = true;
    if (next.data.claude) out.data.claude = next.data.claude;
    if (next.data.thumb) out.data.thumb = next.data.thumb;
    if (cur.data.thumb !== next.data.thumb) out.data.src = next.data.src;
    return out;
  }
  const fresh = (cur.type === "memo" || cur.type === "comment") && cur.data.fresh;
  return { ...out, data: fresh ? { ...next.data, fresh } : next.data } as BoardNode;
}
