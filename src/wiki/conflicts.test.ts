import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { merge3 } from "../store/textMerge";
import { moved, placed, theirsIn } from "./conflicts";

const doc = (text: string) => EditorState.create({ doc: text });
/** Merges, then puts the other version in, as the notice's button does. */
function useTheirs(base: string, ours: string, theirs: string, meanwhile?: { from: number; to?: number; insert: string }) {
  const m = merge3(base, ours, theirs);
  let state = doc(m.text);
  let list = placed(m.conflicts, state.doc.length);
  if (meanwhile) {
    const tr = state.update({ changes: meanwhile });
    list = list.map((c) => moved(c, tr.changes));
    state = tr.state;
  }
  return state.update({ changes: theirsIn(list[0], state.doc) }).state.doc.toString();
}

it("puts a line the user deleted back where it was, not at the top", () => expect(useTheirs("# T\na\nb\n", "# T\nb\n", "# T\nA\nb\n")).toBe("# T\nA\nb\n"));
it("changes the line in conflict, not an earlier one that reads the same", () => expect(useTheirs("- [ ] \nx\nold\n", "- [ ] \nx\n- [ ] \n", "- [ ] \nx\ntheirs\n")).toBe("- [ ] \nx\ntheirs\n"));
it("works on the last line of a page without a final newline", () => {
  expect(useTheirs("a\nb", "a\nmine", "a\ntheirs")).toBe("a\ntheirs");
  expect(useTheirs("a\nb", "a", "a\ntheirs")).toBe("a\ntheirs");
});
it("follows what is typed before, in and after the line", () => {
  expect(useTheirs("a\nb\nc\n", "a\nmine\nc\n", "a\ntheirs\nc\n", { from: 0, insert: "new\n" })).toBe("new\na\ntheirs\nc\n");
  expect(useTheirs("a\nb\nc\n", "a\nmine\nc\n", "a\ntheirs\nc\n", { from: 6, insert: ", more" })).toBe("a\ntheirs\nc\n");
  expect(useTheirs("a\nb", "a\nmine", "a\ntheirs", { from: 6, insert: ", more" })).toBe("a\ntheirs");
  expect(useTheirs("# T\na\nb\n", "# T\nb\n", "# T\nA\nb\n", { from: 4, insert: "typed\n" })).toContain("typed\n");
});
