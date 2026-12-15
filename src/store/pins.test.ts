import { describe, expect, it } from "vitest";
import { mergeMd } from "./format";
import { parseMd, stringifyMd } from "./md";
import { mergePins, newPinId, type Pin, samePins } from "./pins";

const spot: Pin = { id: "p-00000001", kind: "steal", text: '글자 "오버슈트"만\n가져오기', x: 0.42, y: 0.31 };
const frame: Pin = { id: "p-00000002", kind: "skip", text: "camera shake", x: 0.5, y: 0.5, t: 2.433333 };
const whole: Pin = { id: "p-00000003", kind: "steal", text: "전체 톤" };

const md = (lines: string) => `---\nkind: "Image"\n${lines}---\nbody\n`;
const read = (text: string) => parseMd(text).front;
const rewrite = (text: string, pins: Pin[]) => {
  const { front, body } = parseMd(text);
  return stringifyMd({ ...front, pins }, body);
};

describe("pins in a card's md", () => {
  it("round-trips Korean text, quotes, line breaks, a spot, a time and a whole card", () => {
    const text = stringifyMd({ kind: "Video", pins: [spot, frame, whole] }, "body\n");
    expect(read(text).pins).toEqual([spot, frame, whole]);
    expect(parseMd(text).body).toBe("body\n");
    expect(stringifyMd(parseMd(text).front, "body\n")).toBe(text);
    expect(text).toContain('pins:\n  - {"id":"p-00000001","kind":"steal","text":"글자 \\"오버슈트\\"만\\n가져오기","x":0.42,"y":0.31}\n');
  });

  it("keeps every line of a hand-edited block when another pin changes", () => {
    const hand = [
      "pins:",
      "# the good part",
      '  - {"kind":"steal","id":"p-a","text":"one","note":1}',
      "  - steal: not json",
      "",
      '  - {"id":"p-a","kind":"skip","text":"copied line"}',
      '  - {"kind":"steal","text":"no id"}',
      '    # trailing remark',
      '  - {"id":"p-b","kind":"skip","text":"two"}',
    ].join("\n") + "\n";
    const text = md(hand);
    const pins = read(text).pins!;
    expect(pins.map((p) => p.text)).toEqual(["one", "copied line", "no id", "two"]);
    expect(new Set(pins.map((p) => p.id)).size).toBe(4);
    const next = rewrite(text, pins.map((p) => (p.id === "p-b" ? { ...p, text: "three" } : p)));
    expect(next).toBe(text.replace('"text":"two"', '"text":"three"'));
  });

  it("keeps keys it does not know in a pin it rewrites", () => {
    const text = md('pins:\n  - {"id":"p-a","kind":"steal","text":"one","color":"red"}\n');
    const next = rewrite(text, [{ ...read(text).pins![0], kind: "skip" }]);
    expect(next).toContain('{"id":"p-a","kind":"skip","text":"one","color":"red"}');
  });

  it("leaves verdict and reason lines byte for byte while pins are added, edited and removed", () => {
    const old = 'verdict: "dislike"\nreason: |\n  Too busy\n  and loud\n';
    const text = md(old);
    const added = rewrite(text, [spot]);
    expect(added).toContain(old);
    const edited = rewrite(added, [{ ...spot, text: "edited" }]);
    expect(edited).toContain(old);
    expect(rewrite(edited, [])).toBe(text);
  });

  it("leaves the block alone when pins are not given, and drops only pin lines for an empty list", () => {
    const text = md('tags: [a]\npins:\n  - {"id":"p-a","kind":"steal","text":"one"}\n');
    const { front, body } = parseMd(text);
    const { pins: _p, ...without } = front;
    expect(stringifyMd(without, body)).toBe(text);
    expect(rewrite(text, [])).toBe(md("tags: [a]\n"));
    expect(rewrite(md("pins: []\n"), [])).toBe(md("pins: []\n"));
    expect(read(rewrite(md("pins: []\n"), [spot])).pins).toEqual([spot]);
  });

  it("makes ids that are not taken", () => {
    const id = newPinId([spot]);
    expect(id).toMatch(/^p-[0-9a-f]{8}$/);
    expect(id).not.toBe(spot.id);
  });
});

describe("merging pins", () => {
  const A: Pin = { id: "a", kind: "steal", text: "A" };
  const B: Pin = { id: "b", kind: "skip", text: "B" };
  const file = (pins: Pin[], body = "") => stringifyMd({ kind: "Image", pins }, body);
  const merged = (base: Pin[], ours: Pin[], theirs: Pin[]) => {
    const out = mergeMd(file(base), file(ours), file(theirs));
    return out === null ? theirs : (read(out).pins ?? []);
  };

  it("keeps edits to two different pins", () => {
    expect(merged([A, B], [{ ...A, text: "A2" }, B], [A, { ...B, text: "B2" }]).map((p) => p.text)).toEqual(["A2", "B2"]);
  });
  it("keeps what both sides add", () => {
    expect(merged([], [A], [B]).map((p) => p.id)).toEqual(["b", "a"]);
  });
  it("keeps the app's removal and the disk's edit of another", () => {
    expect(merged([A, B], [B], [A, { ...B, text: "B2" }])).toEqual([{ ...B, text: "B2" }]);
  });
  it("lets a pin removed on disk stay removed when the app did not touch it", () => {
    expect(merged([A, B], [A, B], [B])).toEqual([B]);
  });
  it("keeps a pin the app edited though the disk removed it", () => {
    expect(mergePins([A], [{ ...A, text: "A2" }], [])).toEqual([{ ...A, text: "A2" }]);
  });
  it("changes nothing when the app has nothing new", () => {
    expect(mergeMd(file([A]), file([A]), file([A, B]))).toBeNull();
    expect(samePins(undefined, [])).toBe(true);
  });
});
