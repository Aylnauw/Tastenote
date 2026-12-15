import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { demoEdges, demoNodes } from "../demo";
import { integrate } from "../../store/live";
import { fromFiles, toFiles } from "../../store/format";
import { mergeBoard, type RawBoard } from "../../store/merge";
import { arrowLook, readArrowStyle, setArrowStyle, sharedLook } from "./arrowStyle";
import { connectEdge } from "./edit";

const edge = (id: string, data?: Edge["data"]): Edge => ({ id, source: "a", target: "b", type: "elbow", ...(data ? { data } : {}) });
const all = () => true;

describe("arrow style", () => {
  it("drops unknown and default values", () => {
    expect(readArrowStyle({ path: "wavy", color: "white", weight: 4, dash: "dotted", claude: {} })).toEqual({ dash: "dotted" });
    expect(readArrowStyle(undefined)).toEqual({});
  });
  it("changes only the picked arrows and keeps Claude's mark", () => {
    const mark = { change: "c", at: "x", made: true };
    const [a, b] = setArrowStyle([edge("1", { claude: mark }), edge("2")], (e) => e.id === "1", { path: "elbow", color: "red" });
    expect(a.data).toEqual({ claude: mark, path: "elbow", color: "red" });
    expect(b).toEqual(edge("2"));
  });
  it("stores nothing for a value set back to its default", () => {
    const styled = setArrowStyle([edge("1")], all, { path: "straight" });
    expect(setArrowStyle(styled, all, { path: "curved" })).toEqual([edge("1")]);
  });
  it("shares only what every arrow has", () => {
    expect(sharedLook([edge("1", { path: "elbow", color: "red" }), edge("2", { path: "elbow" })])).toEqual({ path: "elbow", weight: "thin", dash: "solid" });
    expect(sharedLook([])).toEqual({});
  });
  it("gives a new arrow the look all the others share, and only that", () => {
    const c = { source: "memo", sourceHandle: "r", target: "psd", targetHandle: "t" };
    const styled = setArrowStyle(demoEdges, all, { path: "elbow", dash: "dashed" });
    expect(connectEdge(demoNodes, styled, c)[demoEdges.length].data).toEqual({ path: "elbow", dash: "dashed" });
    expect(connectEdge(demoNodes, demoEdges, c)[demoEdges.length]).not.toHaveProperty("data");
  });
});

describe("arrow style in board.json", () => {
  const look = { path: "elbow", color: "green", weight: "thick", dash: "dashed" } as const;
  const board = (edges: Edge[]) => toFiles(demoNodes, edges).board;
  const styled = setArrowStyle(demoEdges, all, look);

  it("survives saving and loading", () => {
    const back = fromFiles({ board: JSON.parse(JSON.stringify(board(styled))), md: new Map(), files: new Set(), fileUrl: (f) => f });
    expect(arrowLook(back.edges[0])).toEqual(look);
  });
  it("merges with a change another program made to the same arrow", () => {
    const base = board(demoEdges) as unknown as RawBoard;
    const ours = board(setArrowStyle(demoEdges, all, { color: "red" })) as unknown as RawBoard;
    const theirs = board(setArrowStyle(demoEdges, all, { path: "straight" })) as unknown as RawBoard;
    expect(mergeBoard(base, ours, theirs).board.edges[0]).toMatchObject({ color: "red", path: "straight" });
  });
  it("an open board drops a style that was taken away on disk", () => {
    const build = (b: ReturnType<typeof board>) => fromFiles({ board: b, md: new Map(), files: new Set(), fileUrl: (f) => f });
    const out = integrate({ nodes: demoNodes, edges: styled }, board(styled), board(demoEdges), build);
    expect(out.edges[0]).not.toHaveProperty("data");
  });
});
