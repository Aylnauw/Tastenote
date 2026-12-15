import { describe, expect, it } from "vitest";
import { keepEndings, lineChanges, merge3 } from "./textMerge";

describe("merge3", () => {
  const merged = (base: string, ours: string, theirs: string) => merge3(base, ours, theirs);
  it("takes both sides' lines, also neighbouring ones", () => {
    expect(merged("a\nb\nc\n", "A\nb\nc\n", "a\nb\nC\n")).toEqual({ text: "A\nb\nC\n", conflicts: [] });
    expect(merged("a\nb\n", "A\nb\n", "a\nB\n").text).toBe("A\nB\n");
  });
  it("keeps the user's line when both changed it, and says what the other side had", () => {
    expect(merged("a\nk\n", "mine\nk\n", "theirs\nk\n")).toEqual({ text: "mine\nk\n", conflicts: [{ ours: "mine\n", theirs: "theirs\n", at: 0 }] });
  });
  it("keeps what both added at one place", () => {
    expect(merged("a\n", "a\nx\n", "a\ny\n")).toEqual({ text: "a\nx\ny\n", conflicts: [] });
    expect(merged("a", "a\nx", "a\ny")).toEqual({ text: "a\nx\ny", conflicts: [] });
  });
  it("says where in the result each conflict is, a removed line and a repeated one included", () => {
    const gone = merge3("# T\na\nb\n", "# T\nb\n", "# T\nA\nb\n");
    expect(gone).toEqual({ text: "# T\nb\n", conflicts: [{ ours: "", theirs: "A\n", at: 4 }] });
    const twice = merge3("- [ ] \nx\nold\n", "- [ ] \nx\n- [ ] \n", "- [ ] \nx\ntheirs\n");
    expect(twice.conflicts).toEqual([{ ours: "- [ ] \n", theirs: "theirs\n", at: 9 }]);
    const end = merge3("a\nb", "a\nmine", "a\ntheirs");
    expect(end).toEqual({ text: "a\nmine", conflicts: [{ ours: "mine\n", theirs: "theirs\n", at: 2 }] });
  });
  it("counts the same change once", () => expect(merged("a\nb\n", "a\nB\n", "a\nB\n")).toEqual({ text: "a\nB\n", conflicts: [] }));
  it("never drops a line the user wrote where the other side removed it", () => {
    const r = merged("a\nb\nc\n", "a\nb, and more\nc\n", "a\nc\n");
    expect(r.text).toBe("a\nb, and more\nc\n");
    expect(r.conflicts).toHaveLength(1);
  });
  it("keeps every added line of either side over many random edits", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 300; round++) {
      const base = Array.from({ length: 1 + rnd(8) }, (_, i) => `line ${i}\n`);
      const edit = (tag: string) => {
        const out = [...base];
        for (let k = 0; k <= rnd(3); k++) {
          const at = rnd(out.length + 1);
          if (rnd(3) === 0) out.splice(at, 1);
          else out.splice(at, rnd(2), `${tag} ${round}.${k}\n`);
        }
        return out.join("");
      };
      const [ours, theirs] = [edit("mine"), edit("theirs")];
      const r = merge3(base.join(""), ours, theirs);
      for (const l of ours.match(/mine [\d.]+\n/g) ?? []) expect(r.text, `${round}`).toContain(l);
      for (const l of theirs.match(/theirs [\d.]+\n/g) ?? []) expect(r.text + r.conflicts.map((c) => c.theirs).join(""), `${round}`).toContain(l);
    }
  });
});

describe("keepEndings", () => {
  it("leaves every line the edit did not touch as it was, ending included", () => {
    expect(keepEndings("a\r\nb\nc  \r\n", "a\nB\nc  \n")).toBe("a\r\nB\nc  \r\n");
    expect(keepEndings("a\rb\r", "a\nb\nc\n")).toBe("a\rb\rc\r");
  });
  it("gives new lines the ending most of the file has", () => expect(keepEndings("a\r\nb\r\n", "a\nx\nb\n")).toBe("a\r\nx\r\nb\r\n"));
  it("keeps a missing or present final newline and a BOM", () => {
    expect(keepEndings("\uFEFFa", "\uFEFFb")).toBe("\uFEFFb");
    expect(keepEndings("a\nb", "a\nb\n")).toBe("a\nb\n");
    expect(keepEndings("a\nb\n", "a\nb")).toBe("a\nb");
    expect(keepEndings("", "x\ny")).toBe("x\ny");
  });
  it("never joins two endings into one, which would lose a blank line", () => {
    const plain = (s: string) => s.replace(/\r\n?/g, "\n");
    for (const [was, now] of [["a\rb\n\nc\n", "a\n\nc\n"], ["\r\n\rx\n", "\n\n\nx\n"], ["a\r\nb\r", "a\n\n\nb\n"]]) expect(plain(keepEndings(was, now))).toBe(now);
    let seed = 3;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 20000; i++) {
      const was = Array.from({ length: rnd(7) }, () => ["", "a", "b"][rnd(3)] + ["\n", "\r", "\r\n"][rnd(3)]).join("");
      const now = Array.from({ length: rnd(7) }, () => `${["", "a", "c"][rnd(3)]}\n`).join("");
      expect(plain(keepEndings(was, now))).toBe(now);
    }
  });
  it("is the identity on an unedited page", () => {
    for (const t of ["", "\n", "a", "a\r\n\r\nb  \n\tc\r\n", "| a |\n|---|\n\n\n"]) expect(keepEndings(t, t.replace(/\r\n?/g, "\n"))).toBe(t);
  });
});

describe("lineChanges", () => {
  it("turns one text into another by the lines that differ, latest first never needed", () => {
    const [a, b] = ["a\nb\nc\nd\n", "a\nB\nc\nd\ne\n"];
    const changes = lineChanges(a, b);
    expect(changes).toEqual([{ from: 2, to: 4, insert: "B\n" }, { from: 8, to: 8, insert: "e\n" }]);
  });
});
