import { describe, expect, it } from "vitest";
import { canvasProps, formatZoom, initialUi, isComposingKey, isDeleteKey, isolateModalKey, isPressTarget, keyToTool, uiReducer, whenText, ZOOM_MAX, ZOOM_MIN } from "./uiState";

describe("uiReducer", () => {
  it("toggles the left panel", () => {
    const once = uiReducer(initialUi, { type: "toggleLeft" });
    expect(once.leftOpen).toBe(false);
    expect(uiReducer(once, { type: "toggleLeft" }).leftOpen).toBe(true);
  });
  it("toggles the right panel", () => {
    const once = uiReducer(initialUi, { type: "toggleRight" });
    expect(once.rightOpen).toBe(false);
    expect(uiReducer(once, { type: "toggleRight" }).rightOpen).toBe(true);
  });
  it("sets the tool", () => {
    expect(uiReducer(initialUi, { type: "tool", tool: "hand" }).tool).toBe("hand");
  });
});

describe("keyToTool", () => {
  it("has no Emoji tool since 1.1.5: E picks nothing", () => {
    expect(keyToTool({ key: "e", code: "KeyE" })).toBeNull();
  });
  it("maps v and h", () => {
    expect(keyToTool({ key: "v" })).toBe("select");
    expect(keyToTool({ key: "V" })).toBe("select");
    expect(keyToTool({ key: "h" })).toBe("hand");
    expect(keyToTool({ key: "t" })).toBe("text");
    expect(keyToTool({ key: "x" })).toBeNull();
  });
  it("maps the drawing tools", () => {
    expect(keyToTool({ key: "f" })).toBe("frame");
    expect(keyToTool({ key: "n" })).toBe("memo");
    // FigJam: S is a sticky, R a rectangle.
    expect(keyToTool({ key: "s", code: "KeyS" })).toBe("memo");
    expect(keyToTool({ key: "s" })).toBe("memo");
    expect(keyToTool({ key: "r", code: "KeyR" })).toBe("shape");
    expect(keyToTool({ key: "l" })).toBe("connector");
    expect(keyToTool({ key: "c" })).toBe("comment");
    expect(keyToTool({ key: "c", metaKey: true })).toBeNull();
    expect(keyToTool({ key: "f", target: { tagName: "TEXTAREA" } })).toBeNull();
  });
  it("matches the physical key under a Korean input source", () => {
    expect(keyToTool({ key: "ㅜ", code: "KeyN" })).toBe("memo");
    expect(keyToTool({ key: "ㅍ", code: "KeyV" })).toBe("select");
    expect(keyToTool({ key: "ㅗ", code: "KeyH" })).toBe("hand");
    expect(keyToTool({ key: "ㄹ", code: "KeyF" })).toBe("frame");
    expect(keyToTool({ key: "ㅣ", code: "KeyL" })).toBe("connector");
    expect(keyToTool({ key: "ㅊ", code: "KeyC" })).toBe("comment");
    expect(keyToTool({ key: "n", code: "" })).toBe("memo");
    expect(keyToTool({ key: "ㅅ", code: "KeyT" })).toBe("text");
    expect(keyToTool({ key: "ㅌ", code: "KeyX" })).toBeNull();
  });
  it("ignores keys pressed during IME composition", () => {
    expect(keyToTool({ key: "n", code: "KeyN", isComposing: true })).toBeNull();
    expect(keyToTool({ key: "Process", code: "KeyN", isComposing: true })).toBeNull();
  });
  it("ignores modifier chords", () => {
    expect(keyToTool({ key: "h", metaKey: true })).toBeNull();
    expect(keyToTool({ key: "h", ctrlKey: true })).toBeNull();
    expect(keyToTool({ key: "h", altKey: true })).toBeNull();
  });
  it("ignores typing targets", () => {
    expect(keyToTool({ key: "h", target: { tagName: "INPUT" } })).toBeNull();
    expect(keyToTool({ key: "h", target: { tagName: "TEXTAREA" } })).toBeNull();
    expect(keyToTool({ key: "h", target: { isContentEditable: true } })).toBeNull();
    expect(keyToTool({ key: "h", target: { tagName: "DIV" } })).toBe("hand");
  });
});

describe("formatZoom", () => {
  it("rounds to a percent", () => {
    expect(formatZoom(1)).toBe("100%");
    expect(formatZoom(0.999)).toBe("100%");
    expect(formatZoom(ZOOM_MIN)).toBe("25%");
    expect(formatZoom(ZOOM_MAX)).toBe("200%");
    expect(formatZoom(0.333)).toBe("33%");
  });
});

describe("canvasProps", () => {
  it("hand pans and cannot select", () => {
    expect(canvasProps("hand")).toEqual({ panOnDrag: true, selectionOnDrag: false, elementsSelectable: false, nodesDraggable: false });
  });
  it("select drags nodes; a drag on empty canvas (three-finger drag) draws a selection box", () => {
    expect(canvasProps("select")).toEqual({ panOnDrag: [1, 2], selectionOnDrag: true, elementsSelectable: true, nodesDraggable: true });
  });
  it("placing tools neither drag nor select", () => {
    expect(canvasProps("memo").nodesDraggable).toBe(false);
    expect(canvasProps("frame")).toEqual({ panOnDrag: [1, 2], selectionOnDrag: false, elementsSelectable: false, nodesDraggable: false });
    expect(canvasProps("comment")).toEqual(canvasProps("frame"));
  });
  it("connector keeps elements selectable", () => {
    expect(canvasProps("connector")).toEqual({ panOnDrag: [0, 1, 2], selectionOnDrag: false, elementsSelectable: true, nodesDraggable: false });
  });
});

describe("isDeleteKey", () => {
  it("accepts Delete and Backspace on the canvas", () => {
    expect(isDeleteKey({ key: "Delete" })).toBe(true);
    expect(isDeleteKey({ key: "Backspace" })).toBe(true);
  });
  it("ignores typing targets and modifiers", () => {
    expect(isDeleteKey({ key: "Backspace", target: { tagName: "TEXTAREA" } })).toBe(false);
    expect(isDeleteKey({ key: "Backspace", metaKey: true })).toBe(false);
    expect(isDeleteKey({ key: "a" })).toBe(false);
  });
});

describe("modal key isolation", () => {
  const press = (key: string) => {
    let stopped = false;
    let prevented = false;
    const e = { key, stopPropagation: () => { stopped = true; }, preventDefault: () => { prevented = true; } };
    return { e, result: () => ({ handled: isolateModalKey(e), stopped, prevented }) };
  };
  it("stops every key but Tab from reaching the board, without preventDefault", () => {
    for (const k of ["Backspace", "Delete", " ", "v", "h", "n", "Enter", "Escape", ","]) {
      const p = press(k);
      expect(p.result()).toEqual({ handled: true, stopped: true, prevented: false });
    }
  });
  it("leaves Tab to the focus trap", () => {
    expect(press("Tab").result()).toEqual({ handled: false, stopped: false, prevented: false });
  });
  it("recognises buttons and links as press targets", () => {
    expect(isPressTarget({ tagName: "BUTTON" })).toBe(true);
    expect(isPressTarget({ tagName: "div", getAttribute: (n: string) => (n === "role" ? "button" : null) })).toBe(true);
    expect(isPressTarget({ tagName: "DIV", getAttribute: () => null })).toBe(false);
    expect(isPressTarget(null)).toBe(false);
  });
});

describe("isComposingKey", () => {
  it("is true for isComposing and for keyCode 229 even when isComposing is already false", () => {
    expect(isComposingKey({ isComposing: true })).toBe(true);
    expect(isComposingKey({ isComposing: false, keyCode: 229 })).toBe(true);
    expect(isComposingKey({ isComposing: false, keyCode: 13 })).toBe(false);
    expect(isComposingKey({})).toBe(false);
  });
  it("keeps tool, delete and video keys out of an IME confirm", () => {
    expect(keyToTool({ key: "n", code: "KeyN", isComposing: false, keyCode: 229 })).toBeNull();
    expect(isDeleteKey({ key: "Backspace", keyCode: 229 })).toBe(false);
  });
  it("ignores Delete on a focused button in the right panel, but not on a layer row", () => {
    const btn = (inRight: boolean) => ({ tagName: "BUTTON", closest: (sel: string) => (inRight && sel === "aside.right" ? {} : null) });
    expect(isDeleteKey({ key: "Delete", target: btn(true) })).toBe(false);
    expect(isDeleteKey({ key: "Backspace", target: btn(false) })).toBe(true);
  });
});

describe("whenText", () => {
  const now = new Date(2027, 0, 1, 12, 0);
  it.each([
    [new Date(2027, 0, 1, 9, 5), "Today, 09:05"],
    [new Date(2026, 11, 31, 23, 59), "Yesterday, 23:59"],
    [new Date(2026, 11, 13, 14, 32), "13 Dec 2026, 14:32"],
  ])("%s", (d, out) => expect(whenText(d.toISOString(), now)).toBe(out));
  it("is empty for a broken time", () => expect(whenText("x")).toBe(""));
});

describe("the pin tool", () => {
  it("is I, also under a Korean input source, never while typing or composing", () => {
    expect(keyToTool({ key: "i", code: "KeyI" })).toBe("pin");
    expect(keyToTool({ key: "ㅑ", code: "KeyI" })).toBe("pin");
    expect(keyToTool({ key: "i", code: "KeyI", target: { tagName: "TEXTAREA" } })).toBeNull();
    expect(keyToTool({ key: "i", code: "KeyI", isComposing: true })).toBeNull();
  });
});
