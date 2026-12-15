import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { emphasise, enter, indent, linkOver, tickAt, toggleTask } from "./typing";

/** `|` marks the cursor, or both ends of the selection. */
function run(text: string, f: (s: EditorState) => TransactionSpec | null): string | null {
  const a = text.indexOf("|");
  const b = text.indexOf("|", a + 1);
  const state = EditorState.create({ doc: text.split("|").join(""), selection: { anchor: a, head: b < 0 ? a : b - 1 } });
  const spec = f(state);
  if (!spec) return null;
  const next = state.update(spec).state;
  const { from, to, empty } = next.selection.main;
  const t = next.doc.toString();
  return empty ? `${t.slice(0, from)}|${t.slice(from)}` : `${t.slice(0, from)}|${t.slice(from, to)}|${t.slice(to)}`;
}

describe("enter", () => {
  it("goes on with the list", () => {
    expect(run("- one|", enter)).toBe("- one\n- |");
    expect(run("  * 하나|둘", enter)).toBe("  * 하나\n  * |둘");
    expect(run("- [x] done|", enter)).toBe("- [x] done\n- [ ] |");
    expect(run("> said|", enter)).toBe("> said\n> |");
  });
  it("counts on, and the items after it too", () => {
    expect(run("1. a|\n   - in\n2. b\n3. c\n7. z", enter)).toBe("1. a\n2. |\n   - in\n3. b\n4. c\n7. z");
  });
  it("ends on an empty item, a level at a time", () => {
    expect(run("- a\n  - |", enter)).toBe("- a\n- |");
    expect(run("- a\n- |", enter)).toBe("- a\n|");
  });
  it("leaves plain text, code and the start of an item alone", () => {
    for (const t of ["text|", "```\n- a|\n```", "|- a", "- a|b|"]) expect(run(t, enter)).toBeNull();
  });
});

describe("indent", () => {
  it("goes a level under the item above, and back", () => {
    expect(run("- a\n- b|", (s) => indent(s, 1))).toBe("- a\n  - b|");
    expect(run("- a\n  - b|", (s) => indent(s, 1))).toBe("- a\n  - b|");
    expect(run("- a\n  - b|", (s) => indent(s, -1))).toBe("- a\n- b|");
  });
  it("takes every selected item along, and not the line the selection only reaches", () => {
    expect(run("- a\n- |b\n- c|\n- d", (s) => indent(s, 1))).toBe("- a\n  - |b\n  - c|\n- d");
    expect(run("- a\n- |b\n|- c", (s) => indent(s, 1))).toBe("- a\n  - |b\n|- c");
  });
  it("lets Tab move on outside a list", () => expect(run("te|xt", (s) => indent(s, 1))).toBeNull());
});

describe("tasks", () => {
  it("makes a task, ticks it and unticks it", () => {
    expect(run("- a|", toggleTask)).toBe("- [ ] a|");
    expect(run("|a", toggleTask)).toBe("- [ ] |a");
    expect(run("- [ ] a|", toggleTask)).toBe("- [x] a|");
    expect(run("- [x] a|", toggleTask)).toBe("- [ ] a|");
    expect(run("|", toggleTask)).toBe("- [ ] |");
  });
  it("leaves headings alone", () => expect(run("# a|", toggleTask)).toBeNull());
  it("ticks the one clicked", () => expect(run("|- [ ] a\n  - [x] b", (s) => tickAt(s, 14))).toBe("|- [ ] a\n  - [ ] b"));
});

describe("emphasise", () => {
  const b = (s: EditorState) => emphasise(s, "**");
  const i = (s: EditorState) => emphasise(s, "*");
  it("goes on and off again", () => {
    expect(run("a |word| b", b)).toBe("a **|word|** b");
    expect(run("a **|word|** b", b)).toBe("a |word| b");
    expect(run("a |**word**| b", b)).toBe("a |word| b");
    expect(run("한|글", b)).toBe("**한|글**");
    expect(run("a word|", b)).toBe("a **word**|");
    expect(run("a **word**|", b)).toBe("a word|");
  });
  it("tells bold and italic apart", () => {
    expect(run("**|w|**", i)).toBe("***|w|***");
    expect(run("***|w|***", i)).toBe("**|w|**");
    expect(run("***|w|***", b)).toBe("*|w|*");
  });
  it("marks each line by itself, after its list mark", () => expect(run("|- a\n- b |", b)).toBe("|- **a**\n- **b** |"));
  it("waits for words where there are none", () => {
    expect(run("a | b", b)).toBe("a **|** b");
    expect(run("a **|** b", b)).toBe("a | b");
  });
});

it("a web address pasted over words is their link", () => {
  expect(run("see |this|", (s) => linkOver(s, "https://x.dev/a_(b)"))).toBe("see [this](https://x.dev/a_%28b%29)|");
  expect(run("see |this|", (s) => linkOver(s, "words"))).toBeNull();
  expect(run("see |", (s) => linkOver(s, "https://x.dev"))).toBeNull();
});

describe("links, cards and code", () => {
  const bold = (s: EditorState) => emphasise(s, "**");
  it("are marked whole", () => {
    expect(run("see [[pa|ge]] x", bold)).toBe("see **[[pa|ge]]** x");
    expect(run("**[[pa|ge]]**", bold)).toBe("[[pa|ge]]");
    expect(run("![ab](tastenote://Bo|ard/x.png)", bold)).toBe("**![ab](tastenote://Bo|ard/x.png)**");
    expect(run("|a [one| two](https://a.b) c", bold)).toBe("**|a [one| two](https://a.b)** c");
  });
  it("take no address", () => {
    const over = (s: EditorState) => linkOver(s, "https://a.b");
    expect(run("[[|page|]]", over)).toBeNull();
    expect(run("`a |b| c`", over)).toBeNull();
    expect(run("```\n|b|\n```", over)).toBeNull();
    expect(run("a |b| c", over)).toBe("a [b](https://a.b)| c");
  });
});
