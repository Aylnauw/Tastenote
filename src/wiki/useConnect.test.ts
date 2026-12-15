import { describe, expect, it, vi } from "vitest";
import type { Thing } from "../store/connect";
import type { IdeaKey } from "../store/connect";
import { buildWiki } from "../store/wiki";
import type { NotesUi } from "./useWiki";

// The hooks hold no screen state: one pass through them is enough to try what they write.
vi.mock("react", () => ({ useRef: (v: unknown) => ({ current: v }), useMemo: (f: () => unknown) => f(), useCallback: (f: unknown) => f }));
const { useIdeas } = await import("./useIdeas");
const { useConnect } = await import("./useConnect");

const IDEAS = "wiki/me/Ideas.md";
function open(ideasText: string, more: Record<string, string> = {}) {
  const files = new Map(Object.entries({ [IDEAS]: ideasText, "wiki/A.md": "# A\n", "wiki/B.md": "# B\n", ...more }));
  const says: { text: string; undo?: () => void }[] = [];
  const fs = { read: async (p: string) => files.get(p) ?? null, swap: async (p: string, _was: string | null, next: string) => (files.set(p, next), { ok: true }) };
  const notes = { wiki: { fs, index: buildWiki([...files].map(([path, text]) => ({ path, text }))), reload: async () => {} }, saveRef: { current: null }, setSay: (s: never) => s && says.push(s) } as unknown as NotesUi;
  const ideas = useIdeas(notes)!;
  return { files, says, ideas, connect: useConnect(notes, ideas)!, idea: (i: number): Thing => ({ kind: "idea", idea: ideas.list[i] }) };
}
const page = (name: string): Thing => ({ kind: "page", path: `wiki/${name}.md` });
const last = <T,>(all: T[]): T => all[all.length - 1];
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("useConnect", () => {
  it("changes the idea it was asked to, also when another has the same words", async () => {
    const line = "- [ ] try [[A]] [[B]]\n";
    const e = open(line + line);
    await Promise.all([e.connect.part(e.idea(0), page("A")), e.connect.part(e.idea(0), page("B"))]);
    expect(e.files.get(IDEAS)).toBe("- [ ] try\n- [ ] try [[A]] [[B]]\n");
    const now = e.connect.ideaNow(e.ideas.list[1]) as IdeaKey;
    expect(now).toEqual({ line: "- [ ] try [[A]] [[B]]", nth: 0 });
  });
  it("takes the link back after the idea was ticked", async () => {
    const e = open("- [ ] try (2026-12-15)\n");
    await e.connect.join(e.idea(0), page("A"));
    e.ideas.change(e.ideas.list[0], { done: true });
    await settle();
    last(e.says).undo!();
    await settle();
    expect(e.files.get(IDEAS)).toBe("- [x] try (2026-12-15)\n");
  });
  it("undoes the first of two links on one line", async () => {
    const e = open("- [ ] x\n");
    await e.connect.join(page("A"), page("B"));
    const first = last(e.says);
    await e.connect.join(page("A"), { kind: "board", board: "Refs" });
    first.undo!();
    await settle();
    expect(e.files.get("wiki/A.md")).toBe("# A\n\nRelated: [Refs](tastenote://Refs)\n");
  });
  it("refuses a name no link can hold, and a page that ends inside code", async () => {
    const e = open("- [ ] x\n", { "wiki/C# notes.md": "# C\n", "wiki/open.md": "```\ncode\n" });
    await e.connect.join(page("A"), page("C# notes"));
    expect(e.files.get("wiki/A.md")).toBe("# A\n");
    expect(last(e.says).text).toContain("C# notes");
    await e.connect.join(page("open"), page("A"));
    expect(e.files.get("wiki/open.md")).toBe("```\ncode\n");
    expect(last(e.says).text).toContain("code block");
  });
  it("takes a new idea back", async () => {
    const e = open("- [ ] x\n");
    await e.connect.idea("Paper wall", [page("A")]);
    expect(e.files.get(IDEAS)).toContain("Paper wall [[A]]");
    last(e.says).undo!();
    await settle();
    expect(e.files.get(IDEAS)).toBe("- [ ] x\n");
  });
  it("knows a removed idea is gone, and its twin is not", async () => {
    const e = open("- [ ] x\n- [ ] x\n");
    e.ideas.remove(e.ideas.list[0]);
    await settle();
    expect([e.connect.ideaNow(e.ideas.list[0]), e.connect.ideaNow(e.ideas.list[1])]).toEqual([null, { line: "- [ ] x", nth: 0 }]);
  });
  it("joins two boards through an idea or a page, and takes both links back at once", async () => {
    const e = open("- [ ] x\n");
    const [one, two]: Thing[] = [{ kind: "board", board: "Refs" }, { kind: "card", board: "Other", file: "a.png" }];
    await e.connect.through(e.idea(0), one, two);
    expect(e.files.get(IDEAS)).toBe("- [ ] x [Refs](tastenote://Refs) [a.png](tastenote://Other/a.png)\n");
    last(e.says).undo!();
    await settle();
    expect(e.files.get(IDEAS)).toBe("- [ ] x\n");
    await e.connect.through(page("A"), one, two);
    expect(e.files.get("wiki/A.md")).toBe("# A\n\nRelated: [Refs](tastenote://Refs), [a.png](tastenote://Other/a.png)\n");
    await e.connect.idea("Both", [one, two]);
    expect(e.files.get(IDEAS)).toContain("Both [Refs](tastenote://Refs) [a.png](tastenote://Other/a.png)");
  });
});
