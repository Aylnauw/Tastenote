import { describe, expect, it } from "vitest";
import { spans } from "../wiki/preview";
import { boardLink, onlyRefs, pagesWith, parseRefUrl, refsIn, refText, refUrl, renameRefBoard } from "./refLinks";
import { linksIn } from "./wiki";

const names = ["plain.png", "Poster #1 (final).png", "색 50% [v2].png", "a & b?c=d.mp4", "it's *loud* _x_.jpg", "100%25.png", "한글".normalize("NFD") + ".png", "[[x]].md", "a|b`c`.png", "🙂 (1).gif", "a+b=c;d,e!.webp"];

describe("references", () => {
  it("bring back the same board and file, whatever the name holds", () => {
    for (const board of ["Type refs", "밤 색 (night)", "a#b%"]) {
      for (const file of names) {
        const text = refText(board, file);
        expect(parseRefUrl(refUrl(board, file)), file).toEqual({ board, file: file.normalize("NFC") });
        const [r, ...more] = refsIn(`- x ${text} y`);
        expect([r.board, r.file, r.picture, more.length], file).toEqual([board, file.normalize("NFC"), true, 0]);
        // Nothing in it is taken for a page link, nor drawn as anything but one picture.
        expect(linksIn(text)).toEqual([]);
        expect(spans(text).map((s) => s.kind), file).toEqual(["ref"]);
      }
    }
  });
  it("stay readable in the file", () => expect(refText("밤 색", "색 (1).png")).toBe("![색 (1).png](tastenote://밤%20색/색%20%281%29.png)"));
  it("never lead out of a board's folder", () => {
    for (const url of ["tastenote://", "tastenote://../x", "tastenote://b/..%2Fx", "tastenote://b/.wiki", "tastenote://%2Fetc/x", "tastenote://b/a/c", "tastenote://b/%E0%A4%A", "https://b/a"]) expect(parseRefUrl(url), url).toBeNull();
  });
  it("in code are only text", () => expect(refsIn(`\`${refText("b", "a.png")}\`\n\`\`\`\n${refText("b", "a.png")}\n\`\`\``)).toEqual([]));
  it("follow a renamed board, and no other", () => {
    const t = `${refText("A b", "x.png")} ${refText("A", "x.png")} ${boardLink("A b")} [here](tastenote://A%20b)`;
    expect(renameRefBoard(t, "A b", "새 (1)")).toBe(`${refText("새 (1)", "x.png")} ${refText("A", "x.png")} ${boardLink("새 (1)")} [here](tastenote://새%20%281%29)`);
    expect(renameRefBoard("none", "a", "b")).toBe("none");
  });
  it("tell which pages show a card", () => {
    const pages = [{ path: "a", text: refText("B", "1.png") }, { path: "b", text: boardLink("B") }, { path: "c", text: "" }];
    expect(pagesWith(pages, "B", "1.png")).toEqual(["a"]);
    expect(pagesWith(pages, "B")).toEqual(["a", "b"]);
  });
  it("tell a row of pictures from a line of text", () => {
    expect(onlyRefs(`${refText("B", "1.png")} ${refText("B", "2.png")}`)).toBe(true);
    for (const t of ["", "x", `x ${refText("B", "1.png")}`, boardLink("B")]) expect(onlyRefs(t), t).toBe(false);
  });
});
