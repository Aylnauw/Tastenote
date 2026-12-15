import { describe, expect, it } from "vitest";
import { changeKind, emptyHistory, historyKey, MERGE_MS, record, redo, stepResult, undo } from "./history";

const s = (key: string) => ({ value: key, key, merge: "typing" });

describe("history", () => {
  it("first snapshot is the start, not a step", () => {
    const h = record(emptyHistory<string>(), s("a"), 0);
    expect(undo(h)).toBeNull();
  });

  it("same key replaces the current snapshot without a step", () => {
    let h = record(emptyHistory<string>(), s("a"), 0);
    h = record(h, { value: "a-selected", key: "a" }, 1000);
    expect(h.past).toHaveLength(0);
    expect(h.cur?.value).toBe("a-selected");
  });

  it("undo and redo walk the steps", () => {
    let h = record(emptyHistory<string>(), s("a"), 0);
    h = record(h, s("b"), 1000);
    h = record(h, s("c"), 2000);
    const u1 = undo(h)!;
    expect(u1.apply).toBe("b");
    const u2 = undo(u1.history)!;
    expect(u2.apply).toBe("a");
    expect(undo(u2.history)).toBeNull();
    const r1 = redo(u2.history)!;
    expect(r1.apply).toBe("b");
    // The board then shows "b": recording it is not a new step and keeps the redo.
    const seen = record(r1.history, s("b"), 3000);
    expect(redo(seen)!.apply).toBe("c");
  });

  it("quick changes merge into one step", () => {
    let h = record(emptyHistory<string>(), s("a"), 0);
    h = record(h, s("ab"), 1000);
    h = record(h, s("abc"), 1000 + MERGE_MS - 1);
    expect(undo(h)!.apply).toBe("a");
  });

  it("a delete right after an edit is its own step, so undo brings back the edited item", () => {
    const t = (value: string, merge?: string) => ({ value, key: value, merge });
    let h = record(emptyHistory<string>(), t("memo:"), 0);
    h = record(h, t("memo:x", "m:text"), 1000);
    h = record(h, t("memo:xy", "m:text"), 1100);
    h = record(h, t(""), 1150);
    expect(undo(h)!.apply).toBe("memo:xy");
  });

  it("a new change after undo drops the redo", () => {
    let h = record(emptyHistory<string>(), s("a"), 0);
    h = record(h, s("b"), 1000);
    h = undo(h)!.history;
    h = record(h, s("a"), 1001);
    h = record(h, s("x"), 1002);
    expect(redo(h)).toBeNull();
    expect(undo(h)!.apply).toBe("a");
  });

  it("maps the keys", () => {
    expect(historyKey({ key: "z", code: "KeyZ", metaKey: true })).toBe("undo");
    expect(historyKey({ key: "Z", code: "KeyZ", metaKey: true, shiftKey: true })).toBe("redo");
    // Korean input source: key is a jamo, code is still KeyZ.
    expect(historyKey({ key: "ㅋ", code: "KeyZ", metaKey: true })).toBe("undo");
    expect(historyKey({ key: "z", code: "KeyZ" })).toBeNull();
    expect(historyKey({ key: "y", code: "KeyY", ctrlKey: true })).toBe("redo");
  });
});

describe("changeKind", () => {
  const m = (id: string, data: Record<string, unknown>, x = 0) => ({ id, position: { x, y: 0 }, data });
  it("names one item's changed fields", () => {
    expect(changeKind([m("a", { text: "x" })], [m("a", { text: "xy" })])).toBe("a:data.text");
    expect(changeKind([m("a", { text: "x" })], [m("a", { text: "x" }, 5)])).toBe("a:position");
  });
  it("a colour after typing is a different kind, so it never merges into the typing step", () => {
    expect(changeKind([m("a", { text: "x" })], [m("a", { text: "x", color: "yellow" })])).toBe("a:data.color");
  });
  it("is undefined for adds, removes and several items at once", () => {
    expect(changeKind([m("a", {})], [m("a", {}), m("b", {})])).toBeUndefined();
    expect(changeKind([m("a", { t: 1 }), m("b", { t: 1 })], [m("a", { t: 2 }), m("b", { t: 2 })])).toBeUndefined();
  });
});

describe("passive changes", () => {
  it("update the current step without a new one and keep the redo", () => {
    let h = record(emptyHistory<string>(), s("empty"), 0);
    h = record(h, { value: "card", key: "card" }, 1000);
    h = record(h, { value: "card fitted", key: "card fitted", passive: true }, 1100);
    h = record(h, { value: "liked", key: "liked" }, 3000);
    const u = undo(h)!;
    expect(u.apply).toBe("card fitted");
    const u2 = undo(u.history)!;
    expect(u2.apply).toBe("empty");
    // Redo puts the card back; it fits itself again, which must not drop the rest of the redo.
    const r1 = redo(u2.history)!;
    const again = record(r1.history, { value: "card fitted", key: "card fitted", passive: true }, 5000);
    expect(redo(again)!.apply).toBe("liked");
  });
});

describe("pin changes", () => {
  it("never merge, so each is its own undo step", () => {
    const a = { id: "m", data: { pins: [] as unknown[] } };
    expect(changeKind([a], [{ ...a, data: { pins: [1] } }])).toBeUndefined();
  });
});

describe("stepResult", () => {
  type N = { id: string; v: number; selected?: boolean };
  const key = (n: N) => `${n.id}${n.v}`;
  const ids = (r: { selected: Set<string> }) => [...r.selected];

  it("selects and shows what the step brought back", () => {
    const r = stepResult<N>([{ id: "a", v: 1, selected: true }], [{ id: "a", v: 1 }, { id: "b", v: 1 }], key);
    expect(ids(r)).toEqual(["b"]);
    expect(r.changed?.id).toBe("b");
    expect(r.gone).toBeUndefined();
  });

  it("else what it changed", () => {
    const r = stepResult<N>([{ id: "a", v: 1, selected: true }, { id: "b", v: 1 }], [{ id: "a", v: 1 }, { id: "b", v: 2 }], key);
    expect(ids(r)).toEqual(["b"]);
    expect(r.changed?.id).toBe("b");
  });

  it("else keeps what was selected and still exists, and says what went", () => {
    const r = stepResult<N>([{ id: "a", v: 1, selected: true }, { id: "b", v: 1, selected: true }], [{ id: "a", v: 1 }], key);
    expect(ids(r)).toEqual(["a"]);
    expect(r.changed).toBeUndefined();
    expect(r.gone?.id).toBe("b");
  });
});
