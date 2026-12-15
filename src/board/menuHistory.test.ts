import { describe, expect, it } from "vitest";
import { runMenuHistory } from "./menuHistory";

type Sent = { key: string; code: string; metaKey: boolean; shiftKey: boolean };
function setup(opts: { typing: boolean; handled: boolean }) {
  const sent: Sent[] = [];
  const execs: string[] = [];
  runMenuHistory("redo", {
    target: { tag: "x" },
    isTyping: () => opts.typing,
    send: (_t, init) => {
      sent.push(init);
      return opts.handled;
    },
    exec: (c) => void execs.push(c),
  });
  return { sent, execs };
}

describe("Edit > Undo and Redo from the menu bar", () => {
  it("send the same key the board listens for, with Shift for Redo", () => {
    const { sent } = setup({ typing: false, handled: true });
    expect(sent).toEqual([{ key: "z", code: "KeyZ", metaKey: true, shiftKey: true }]);
  });

  it("on the board, the key does the work and nothing else runs", () => {
    expect(setup({ typing: false, handled: true }).execs).toEqual([]);
  });

  it("inside a text field nothing on the board changes: the text field's own redo runs", () => {
    expect(setup({ typing: true, handled: false }).execs).toEqual(["redo"]);
  });

  it("an editor that took the key itself (the wiki page) is not asked twice", () => {
    expect(setup({ typing: true, handled: true }).execs).toEqual([]);
  });
});
