import { describe, expect, it } from "vitest";
import { mergeBoard, type Raw, type RawBoard, same, unitsOf, withUnit } from "./merge";

const memo = (id: string, text: string, x = 0, extra: Raw = {}): Raw => ({
  id,
  position: { x, y: 0 },
  width: 184,
  height: 184,
  type: "memo",
  data: { text, author: "Aylyn" },
  ...extra,
});
const frame = (id: string, x: number, y: number): Raw => ({ id, position: { x, y }, width: 400, height: 300, type: "frame", data: { title: id } });
const edge = (id: string, source: string, target: string): Raw => ({ id, source, target, sourceHandle: null, targetHandle: null });
const board = (nodes: unknown[], edges: unknown[] = []): RawBoard => ({ version: 1, nodes, edges });
const node = (b: RawBoard, id: string) => (b.nodes as Raw[]).find((n) => n.id === id) as Raw & { data: Raw; position: Raw };
const ids = (b: RawBoard) => (b.nodes as Raw[]).map((n) => n.id);

describe("mergeBoard", () => {
  it("different items changed on both sides both survive", () => {
    const r = mergeBoard(board([memo("a", "a"), memo("b", "b")]), board([memo("a", "A!"), memo("b", "b")]), board([memo("a", "a"), memo("b", "B!")]));
    expect(node(r.board, "a").data.text).toBe("A!");
    expect(node(r.board, "b").data.text).toBe("B!");
    expect(r).toMatchObject({ changed: true, conflicts: [] });
  });

  it("different fields of one item both survive", () => {
    const r = mergeBoard(board([memo("a", "a")]), board([memo("a", "mine")]), board([memo("a", "a", 500)]));
    expect(node(r.board, "a")).toMatchObject({ data: { text: "mine" }, position: { x: 500, y: 0 } });
  });

  it("same text changed: ours stays, conflict reported", () => {
    const r = mergeBoard(board([memo("a", "a")]), board([memo("a", "mine")]), board([memo("a", "theirs")]));
    expect(node(r.board, "a").data.text).toBe("mine");
    expect(r.conflicts).toEqual([{ id: "a", unit: "data.text" }]);
  });

  it("position and parentId move together", () => {
    const base = board([frame("f", 100, 100), memo("a", "a", 0)]);
    const ours = board([frame("f", 100, 100), memo("a", "a", 900)]);
    const theirs = board([frame("f", 100, 100), memo("a", "a", 20, { parentId: "f" })]);
    const n = node(mergeBoard(base, ours, theirs).board, "a");
    expect(n.position).toEqual({ x: 900, y: 0 });
    expect(n.parentId).toBeUndefined();
  });

  it("added on both sides: both kept", () => {
    const r = mergeBoard(board([memo("a", "a")]), board([memo("a", "a"), memo("mine", "m")]), board([memo("a", "a"), memo("theirs", "t")]));
    expect(ids(r.board).sort()).toEqual(["a", "mine", "theirs"]);
  });

  it("we deleted: gone, whether or not they edited it", () => {
    const base = board([memo("a", "a"), memo("b", "b")]);
    const ours = board([memo("b", "b")]);
    expect(ids(mergeBoard(base, ours, base).board)).toEqual(["b"]);
    expect(ids(mergeBoard(base, ours, board([memo("a", "edited"), memo("b", "b")])).board)).toEqual(["b"]);
  });

  it("they deleted: gone when we did not touch it, kept when we edited it", () => {
    const base = board([memo("a", "a"), memo("b", "b")]);
    const theirs = board([memo("b", "b")]);
    const r = mergeBoard(base, base, theirs);
    expect(ids(r.board)).toEqual(["b"]);
    expect(r.changed).toBe(false);
    expect(ids(mergeBoard(base, board([memo("a", "mine"), memo("b", "b")]), theirs).board).sort()).toEqual(["a", "b"]);
  });

  it("unknown node types, unknown keys and duplicate ids on disk are kept", () => {
    const base = board([memo("a", "a")]);
    const odd = [memo("a", "a", 0, { future: 1 }), { id: "z", type: "hologram" }, { noId: true }, memo("a", "second a")];
    const r = mergeBoard(base, board([memo("a", "mine")]), { ...board(odd), theme: "x" });
    expect(r.board.nodes).toHaveLength(4);
    expect(node(r.board, "a")).toMatchObject({ future: 1, data: { text: "mine" } });
    expect(r.board.theme).toBe("x");
  });

  it("a child whose frame went stays at its absolute place", () => {
    const base = board([frame("f", 100, 50)]);
    const theirs = board([frame("f", 100, 50), memo("new", "n", 20, { parentId: "f" })]);
    const n = node(mergeBoard(base, board([]), theirs).board, "new");
    expect(n.parentId).toBeUndefined();
    expect(n.position).toEqual({ x: 120, y: 50 });
  });

  it("an orphan two frames deep climbs to the frame that is left", () => {
    const base = board([frame("f", 100, 50), { ...frame("g", 10, 10), parentId: "f" }]);
    const theirs = board([...base.nodes, memo("new", "n", 5, { parentId: "g" })]);
    const n = node(mergeBoard(base, board([frame("f", 100, 50)]), theirs).board, "new");
    expect(n).toMatchObject({ parentId: "f", position: { x: 15, y: 10 } });
  });

  it("an arrow whose end went is dropped", () => {
    const base = board([memo("a", "a"), memo("b", "b")]);
    const theirs = board([memo("a", "a"), memo("b", "b")], [edge("e", "a", "b")]);
    expect(mergeBoard(base, board([memo("b", "b")]), theirs).board.edges).toEqual([]);
  });

  it("nothing new: changed is false and board is theirs", () => {
    const base = board([memo("a", "a")], []);
    const theirs = board([memo("a", "theirs"), memo("n", "n")]);
    const r = mergeBoard(base, structuredClone(base), theirs);
    expect(r.changed).toBe(false);
    expect(r.board).toBe(theirs);
    // A dangling arrow that was already on disk is no reason to write.
    const dangling = board([memo("a", "a")], [edge("e", "a", "gone")]);
    expect(mergeBoard(base, base, dangling).changed).toBe(false);
  });

  it("both made the same change: nothing to write, no conflict", () => {
    const both = board([memo("a", "same")]);
    expect(mergeBoard(board([memo("a", "a")]), both, structuredClone(both))).toMatchObject({ changed: false, conflicts: [] });
  });

  it("our reordering is kept, their new items go last", () => {
    const [a, b, n] = [memo("a", "a"), memo("b", "b"), memo("n", "n")];
    const r = mergeBoard(board([a, b]), board([b, a]), board([a, n, b]));
    expect(ids(r.board)).toEqual(["b", "a", "n"]);
  });

  it("an item brought back by undo returns to its place in the stack", () => {
    const [a, b, c, n] = [memo("a", "a"), memo("b", "b"), memo("c", "c"), memo("n", "n")];
    expect(ids(mergeBoard(board([a, c]), board([a, b, c]), board([a, c, n])).board)).toEqual(["a", "b", "c", "n"]);
  });

  it("our new items go last and their order is kept", () => {
    const [a, b, m] = [memo("a", "a"), memo("b", "b"), memo("m", "m")];
    expect(ids(mergeBoard(board([a, b]), board([a, b, m]), board([b, a])).board)).toEqual(["b", "a", "m"]);
  });
});

describe("units", () => {
  it("splits an item into the parts that change together", () => {
    expect([...unitsOf(memo("a", "a", 0, { parentId: "f" })).keys()].sort()).toEqual(["data.author", "data.text", "place", "size", "type"]);
    expect([...unitsOf({ id: "i", type: "ink", data: { points: [0, 0], vw: 1, vh: 1, ink: "red" } }).keys()].sort()).toEqual(["data.ink", "stroke", "type"]);
    expect([...unitsOf(edge("e", "a", "b")).keys()]).toEqual(["ends"]);
  });

  it("withUnit sets and clears, and writes keys in the app's order", () => {
    const n = memo("a", "a");
    const moved = withUnit(n, "place", { position: { x: 1, y: 2 }, parentId: "f" });
    expect(Object.keys(moved)).toEqual(["id", "position", "width", "height", "parentId", "type", "data"]);
    const back = withUnit(moved, "place", { position: { x: 0, y: 0 } });
    expect(JSON.stringify(back)).toBe(JSON.stringify(n));
    expect(withUnit(withUnit(n, "data.color", { color: "yellow" }), "data.color", null)).toEqual(n);
  });

  it("same ignores key order and undefined", () => {
    expect(same({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2, d: undefined }], a: 1 })).toBe(true);
    expect(same({ a: 1 }, { a: 2 })).toBe(false);
    expect(same(null, {})).toBe(false);
    expect(same([1], { 0: 1 })).toBe(false);
  });
});

describe("replies in a thread", () => {
  const reply = (id: string, author: string, text: string, at = `2026-12-13T10:00:0${id.length}.000Z`): Raw => ({ id, author, text, at });
  const thread = (replies?: Raw[], extra: Raw = {}): Raw => ({ id: "t", position: { x: 0, y: 0 }, type: "comment", data: { author: "Aylyn", text: "why?", ...(replies ? { replies } : {}), ...extra } });
  const replies = (b: RawBoard) => node(b, "t").data.replies as Raw[] | undefined;
  const merged = (b: Raw, o: Raw, t: Raw) => mergeBoard(board([b]), board([o]), board([t]));

  it("the user and Claude reply at the same moment: both stay, in order of time", () => {
    const mine = reply("r1", "Aylyn", "mine", "2026-12-13T10:00:05.000Z");
    const claudes = reply("r2", "Claude", "Claude's", "2026-12-13T10:00:04.000Z");
    const r = merged(thread(), thread([mine]), thread([claudes]));
    expect(replies(r.board)).toEqual([claudes, mine]);
    expect(r).toMatchObject({ changed: true, conflicts: [] });
    const first = reply("r0", "Aylyn", "first", "2026-12-13T09:00:00.000Z");
    expect(replies(merged(thread([first]), thread([first, mine]), thread([first, claudes])).board)).toEqual([first, claudes, mine]);
  });

  it("a reply on disk stays when the user resolves, edits the comment or does nothing", () => {
    const claudes = reply("r2", "Claude", "c");
    const r = merged(thread(), thread(undefined, { resolved: true, text: "edited" }), thread([claudes]));
    expect(node(r.board, "t").data).toMatchObject({ resolved: true, text: "edited", replies: [claudes] });
    const none = merged(thread(), thread(), thread([claudes]));
    expect(none.changed).toBe(false);
  });

  it("a reply one side took away stays away; the other side's new one stays", () => {
    const [a, b, c] = [reply("a", "Claude", "a"), reply("bb", "Aylyn", "b"), reply("ccc", "Claude", "c")];
    expect(replies(merged(thread([a]), thread(), thread([a, b])).board)).toEqual([b]);
    expect(replies(merged(thread([a]), thread([a, b]), thread([c])).board)).toEqual([b, c]);
    expect(replies(merged(thread([a]), thread(), thread([a])).board)).toBeUndefined();
  });

  it("what the app cannot read in a thread stays", () => {
    const odd = { id: "x", mood: "?" };
    const mine = reply("r1", "Aylyn", "mine");
    expect(replies(merged(thread(), thread([mine]), thread([odd])).board)).toEqual([odd, mine]);
  });
});
