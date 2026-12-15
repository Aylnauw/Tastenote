import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { BoardNode } from "../board/types";
import { fromFiles, toFiles } from "./format";
import { type Build, integrate, nextBase, viewOf } from "./live";

const build: Build = (board) => fromFiles({ board, md: new Map(), files: new Set(["a.png"]), fileUrl: (f) => `u/${f}` });
const memo = (id: string, text: string, x = 0, extra: object = {}): BoardNode =>
  ({ id, type: "memo", position: { x, y: 0 }, width: 184, height: 184, data: { text, author: "Aylyn" }, ...extra }) as BoardNode;
const media = (id: string, extra: object = {}): BoardNode =>
  ({ id, type: "media", position: { x: 0, y: 0 }, data: { kind: "Image", name: "a.png", file: "a.png", src: "u/a.png", tw: 200, ar: 1, verdict: "like", reason: "r", px: { w: 9, h: 9 }, ...extra } }) as BoardNode;
const frame = (id: string, x: number): BoardNode => ({ id, type: "frame", position: { x, y: 0 }, width: 400, height: 300, zIndex: -100, data: { title: id } }) as BoardNode;
const file = (nodes: BoardNode[], edges: Edge[] = []) => toFiles(nodes, edges).board;
const text = (n: BoardNode | undefined) => (n?.type === "memo" ? n.data.text : undefined);
const byId = (ns: BoardNode[], id: string) => ns.find((n) => n.id === id);

describe("integrate", () => {
  const a = memo("a", "a");
  const m = media("m");
  const start = { nodes: [a, m], edges: [] as Edge[] };
  const base = file(start.nodes);

  it("nothing new on disk: the very same arrays", () => {
    const r = integrate(start, base, structuredClone(base), build);
    expect(r.nodes).toBe(start.nodes);
    expect(r.edges).toBe(start.edges);
  });

  it("a new item comes in and untouched nodes keep identity", () => {
    const r = integrate(start, base, file([a, m, memo("n", "from Claude", 300)]), build);
    expect(r.nodes.map((n) => n.id)).toEqual(["a", "m", "n"]);
    expect(r.nodes[0]).toBe(a);
    expect(r.nodes[1]).toBe(m);
    expect(text(r.nodes[2])).toBe("from Claude");
  });

  it("a moved card keeps its md values, pixels and selection", () => {
    const sel = { ...m, selected: true, measured: { width: 200, height: 200 } } as BoardNode;
    const moved = { ...m, position: { x: 50, y: 60 }, data: { ...m.data, tw: 320 } } as BoardNode;
    const n = byId(integrate({ nodes: [a, sel], edges: [] }, base, file([a, moved]), build).nodes, "m")!;
    expect(n).toMatchObject({ position: { x: 50, y: 60 }, selected: true, data: { tw: 320, verdict: "like", reason: "r", px: { w: 9, h: 9 } } });
  });

  it("the user's unsaved change of the same note wins, other fields come in", () => {
    const mine = { nodes: [memo("a", "mine"), m], edges: [] };
    const r = integrate(mine, base, file([memo("a", "theirs", 77), m]), build);
    expect(byId(r.nodes, "a")).toMatchObject({ data: { text: "mine" }, position: { x: 77, y: 0 } });
  });

  it("a fresh note being written stays in edit mode", () => {
    const fresh = memo("f", "typ", 0, { selected: true, data: { text: "typ", author: "Aylyn", fresh: true } });
    const r = integrate({ nodes: [a, m, fresh], edges: [] }, base, file([a, m, memo("n", "n")]), build);
    expect(byId(r.nodes, "f")).toBe(fresh);
    expect(byId(r.nodes, "n")).toBeDefined();
  });

  it("cards still copying stay, with their arrows", () => {
    const copying = media("c", { copying: "t1", file: "" });
    const e: Edge = { id: "e", source: "a", target: "c", type: "elbow" };
    const r = integrate({ nodes: [a, m, copying], edges: [e] }, base, file([a, m, memo("n", "n")]), build);
    expect(byId(r.nodes, "c")).toBe(copying);
    expect(r.edges).toEqual([e]);
  });

  it("removed on disk: gone with its arrow", () => {
    const e: Edge = { id: "e", source: "a", target: "m", type: "elbow", sourceHandle: null, targetHandle: null };
    const r = integrate({ nodes: [a, m], edges: [e] }, file([a, m], [e]), file([m]), build);
    expect(r.nodes).toEqual([m]);
    expect(r.edges).toEqual([]);
  });

  it("parents come before children and frames keep their depth", () => {
    const inner = { ...frame("g", 10), parentId: "f" } as BoardNode;
    const r = integrate(start, base, file([{ ...a, parentId: "g" } as BoardNode, m, inner, frame("f", 0)]), build);
    const ids = r.nodes.map((n) => n.id);
    expect(ids.indexOf("f")).toBeLessThan(ids.indexOf("g"));
    expect(ids.indexOf("g")).toBeLessThan(ids.indexOf("a"));
    expect(byId(r.nodes, "g")!.zIndex).toBe(-99);
  });

  it("a held field is left alone now and applied once it is free", () => {
    const disk = file([memo("a", "theirs", 77), m]);
    const hold = (id: string, unit: string) => id === "a" && unit === "data.text";
    const r = integrate(start, base, disk, build, hold);
    expect(byId(r.nodes, "a")).toMatchObject({ data: { text: "a" }, position: { x: 77, y: 0 } });
    const base2 = nextBase(base, disk, hold);
    // Nothing typed after all: theirs comes in. Something typed: it stays.
    expect(text(byId(integrate(r, base2, disk, build).nodes, "a"))).toBe("theirs");
    const typed = { nodes: r.nodes.map((n) => (n.id === "a" ? memo("a", "typed", 77) : n)), edges: [] };
    expect(text(byId(integrate(typed, base2, disk, build).nodes, "a"))).toBe("typed");
  });

  it("an item held by the user is not taken away under the pointer", () => {
    const disk = file([m]);
    const hold = (id: string) => id === "a";
    const r = integrate(start, base, disk, build, hold);
    expect(byId(r.nodes, "a")).toBe(a);
    expect(byId(integrate(r, nextBase(base, disk, hold), disk, build).nodes, "a")).toBeUndefined();
  });
});

describe("viewOf", () => {
  it("reads a board as the app would write it, null when broken", () => {
    const b = file([memo("a", "a")]);
    expect(viewOf(JSON.stringify(b))).toEqual(b);
    expect(viewOf('{"version":1,"nodes":[{"id":"x","type":"hologram"}],"edges":[]}')).toEqual({ version: 1, nodes: [], edges: [] });
    expect(viewOf("{oops")).toBeNull();
    expect(viewOf('{"version":2,"nodes":[]}')).toBeNull();
  });
});
