import { describe, expect, it } from "vitest";
import type { Conflict } from "../store/textMerge";
import { createPageSync, type Lost, type Memory } from "./pageSync";

/** One page on a disk others write to, and an editor holding its text. */
function setup(text: string | null, opts: { busy?: () => boolean; memory?: Memory } = {}) {
  const disk = { text, writes: 0, fail: false, noKeep: false };
  const editor = { text: (text ?? "").replace(/\r\n?/g, "\n") };
  const kept: string[] = [];
  const conflicts: Conflict[] = [];
  const lost: Lost[] = [];
  let between: (() => void) | null = null;
  const sync = createPageSync({
    path: "wiki/a/p.md",
    base: text ?? "",
    fs: {
      async read() {
        return disk.text;
      },
      async swap(_p, expected, next) {
        between?.();
        between = null;
        await Promise.resolve();
        if (disk.fail) throw new Error("disk full");
        if (disk.text !== expected) return { ok: false, current: disk.text };
        if (disk.text !== next) disk.writes++;
        disk.text = next;
        return { ok: true, current: next };
      },
      async keep(_p, t) {
        if (disk.noKeep) throw new Error("cannot keep");
        kept.push(t);
      },
    },
    get: () => editor.text,
    apply: (t) => void (editor.text = t),
    busy: opts.busy ?? (() => false),
    onConflict: (c) => conflicts.push(...c),
    onLost: (l) => lost.push(l),
    memory: opts.memory,
  });
  return { disk, editor, kept, conflicts, lost, sync, slipIn: (f: () => void) => void (between = f) };
}

describe("a page and its file", () => {
  it("writes nothing for a page that was not edited, whatever its line endings", async () => {
    for (const t of ["a\r\nb\r\n", "a\n\nb", "", "\uFEFFx\r\n"]) {
      const s = setup(t);
      await s.sync.save();
      await s.sync.check();
      expect([s.disk.writes, s.disk.text]).toEqual([0, t]);
    }
  });
  it("changes only the edited line", async () => {
    const s = setup("a  \r\n| ㄱ | b |\r\nc\n");
    s.editor.text = s.editor.text.replace("c", "C");
    await s.sync.save();
    expect(s.disk.text).toBe("a  \r\n| ㄱ | b |\r\nC\n");
  });
  it("merges an outside edit of another line into the file and the editor", async () => {
    const s = setup("a\nb\nc\n");
    s.editor.text = "mine\nb\nc\n";
    s.disk.text = "a\nb\ntheirs\n";
    await s.sync.save();
    expect([s.disk.text, s.editor.text, s.conflicts]).toEqual(["mine\nb\ntheirs\n", "mine\nb\ntheirs\n", []]);
  });
  it("keeps the user's line when the same one changed outside, and keeps the other outside the wiki", async () => {
    const s = setup("a\nb\n");
    s.editor.text = "mine\nb\n";
    s.disk.text = "theirs\nb\n";
    await s.sync.save();
    expect(s.disk.text).toBe("mine\nb\n");
    expect(s.conflicts).toEqual([{ ours: "mine\n", theirs: "theirs\n", at: 0 }]);
    expect(s.kept).toEqual(["theirs\nb\n"]);
  });
  it("shows an outside change in a page that is only being read", async () => {
    const s = setup("a\n");
    s.disk.text = "b\n";
    await s.sync.check();
    expect([s.editor.text, s.disk.writes]).toEqual(["b\n", 0]);
  });
  it("loses nothing typed while a save is under way", async () => {
    const s = setup("a\nb\nc\n");
    s.editor.text = "A\nb\nc\n";
    s.slipIn(() => { s.editor.text = "A\nb, typed\nc\n"; s.disk.text = "a\nb\nC\n"; });
    await s.sync.save();
    expect([s.editor.text, s.disk.text]).toEqual(["A\nb, typed\nC\n", "A\nb, typed\nC\n"]);
  });
  it("waits with an outside change while a syllable is being composed, and takes it when leaving", async () => {
    let busy = true;
    const s = setup("a\nb\n", { busy: () => busy });
    s.editor.text = "가\nb\n";
    s.disk.text = "a\nB\n";
    await s.sync.save();
    expect([s.disk.text, s.editor.text, s.sync.pending()]).toEqual(["a\nB\n", "가\nb\n", true]);
    await s.sync.save(true);
    expect(s.disk.text).toBe("가\nB\n");
    busy = false;
  });
  it("writes the user's text back when the page was removed outside while they typed", async () => {
    const s = setup("a\n");
    s.editor.text = "a\nmore\n";
    s.disk.text = null;
    await s.sync.save();
    expect(s.disk.text).toBe("a\nmore\n");
  });
  it("does not write over the other version before a copy of it is kept", async () => {
    const s = setup("a\n");
    s.editor.text = "mine\n";
    s.disk.text = "theirs\n";
    s.disk.noKeep = true;
    await expect(s.sync.save()).rejects.toThrow("cannot keep");
    expect(s.disk.text).toBe("theirs\n");
    s.disk.noKeep = false;
    await s.sync.save();
    expect([s.disk.text, s.kept]).toEqual(["mine\n", ["theirs\n"]]);
  });
  it("keeps a copy when an outside write drops words the user had saved here", async () => {
    const s = setup("a\nb\n");
    s.editor.text = "a\nmy words\nb\n";
    await s.sync.save();
    s.disk.text = "a\nB\n"; // written by a program that had read the page before
    await s.sync.check();
    expect(s.editor.text).toBe("a\nB\n");
    expect(s.kept).toEqual(["a\nmy words\nb\n"]);
    s.disk.text = "a\nB\nc\n";
    await s.sync.check();
    expect(s.kept).toHaveLength(1);
  });
  it("fails out loud and keeps the text for the next try", async () => {
    const s = setup("a\n");
    s.editor.text = "b\n";
    s.disk.fail = true;
    await expect(s.sync.save()).rejects.toThrow("disk full");
    expect(s.sync.pending()).toBe(true);
    s.disk.fail = false;
    await s.sync.save();
    expect(s.disk.text).toBe("b\n");
  });
});

describe("words another program wrote over", () => {
  const P = "a\nb\nc\n";
  async function typed(text: string, memory?: Memory) {
    const s = setup(P, { memory });
    s.editor.text = text;
    await s.sync.save();
    return s;
  }
  it("says which words are gone, and puts them back beside what the other program wrote", async () => {
    const s = await typed("a\nb\nmine 내 문장\nc\n");
    s.disk.text = "a\nb\nc\nits own line\n";
    await s.sync.check();
    expect(s.lost.map((l) => l.lines)).toEqual([["mine 내 문장"]]);
    expect(s.lost[0].putBack(s.editor.text)).toBe("a\nb\nmine 내 문장\nc\nits own line\n");
  });
  it("puts them back around what the user typed since", async () => {
    const s = await typed("a\nb\nmine\nc\n");
    s.disk.text = P;
    await s.sync.check();
    expect(s.lost[0].putBack("a, later\nb\nc\n")).toBe("a, later\nb\nmine\nc\n");
  });
  it("puts back a line the user had changed, not added", async () => {
    const s = await typed("a\nb, changed\nc\n");
    s.disk.text = P;
    await s.sync.check();
    expect(s.lost[0].putBack(P)).toBe("a\nb, changed\nc\n");
  });
  it("knows an old copy from any earlier save, not only the last", async () => {
    const s = await typed("a\none\nb\nc\n");
    s.editor.text = "a\none\nb\nc\ntwo\n";
    await s.sync.save();
    s.disk.text = "a\none\nb\nc\n";
    await s.sync.check();
    expect(s.lost.map((l) => l.lines)).toEqual([["two"]]);
    s.editor.text = s.lost[0].putBack(s.editor.text);
    await s.sync.save();
    s.disk.text = P;
    await s.sync.check();
    expect(s.lost[1].lines).toEqual(["one", "two"]);
    expect(s.lost[1].putBack(s.editor.text)).toBe("a\none\nb\nc\ntwo\n");
  });
  it("stays quiet when the user's line was edited as it is now", async () => {
    const s = await typed("a\nb\nmine\nc\n");
    s.disk.text = "a\nb\nmine, and more\nc\n";
    await s.sync.check();
    expect(s.lost).toEqual([]);
  });
  it("stays quiet about changes elsewhere and about what the user removed", async () => {
    const s = await typed("a\nb\nmine\nc\n");
    s.disk.text = "A\nb\nmine\nc\n";
    await s.sync.check();
    s.editor.text = "A\nb\nc\n";
    await s.sync.save();
    s.disk.text = "A\nb\nC\n";
    await s.sync.check();
    expect(s.lost).toEqual([]);
  });
  it("stays quiet about the earlier wording of a line the user is changing", async () => {
    const s = await typed("a\nmine\nc\n");
    s.editor.text = "a\nmine, again\nc\n";
    s.disk.text = P;
    await s.sync.save();
    expect(s.disk.text).toContain("mine, again");
    expect(s.lost).toEqual([]);
  });
  it("says it when the old copy came while the page was closed", async () => {
    const memory: Memory = {};
    await typed("a\nb\nmine\nc\n", memory);
    const back = setup(P, { memory });
    await back.sync.check();
    expect(back.lost.map((l) => l.lines)).toEqual([["mine"]]);
    expect(back.lost[0].putBack(P)).toBe("a\nb\nmine\nc\n");
    expect(back.kept).toEqual(["a\nb\nmine\nc\n"]);
  });
});
