import { onlyRefs, refsIn } from "../store/refLinks";
import { lines } from "./preview";

/** How many pictures of cards go side by side before a new line begins. */
const ROW = 3;

/**
 * Where something put on a page goes: after the line at `head`, or at the end of a page nobody has
 * been writing on (`head` 0). Pictures of cards join a row of them; text gets a place of its own.
 */
export function placeOn(text: string, head: number, piece: string): { from: number; to: number; insert: string } {
  const list = lines(text);
  let i = head > 0 ? list.findIndex((l) => l.from <= head && head <= l.to) : list.length - 1;
  if (head === 0) while (i > 0 && list[i].kind === "blank") i--;
  // Never inside a table or a block of code.
  while (list[i].kind === "table" && list[i + 1]?.kind === "table") i++;
  const open = () => list.slice(0, i + 1).filter((l) => l.kind === "fence").length % 2 === 1;
  while (open() && list[i + 1]) i++;
  const l = list[i];
  const line = text.slice(l.from, l.to);
  const picture = onlyRefs(piece);
  if (picture && onlyRefs(line) && refsIn(line).length < ROW) return { from: l.to, to: l.to, insert: ` ${piece}` };
  if (l.kind === "blank") return { from: l.from, to: l.to, insert: i > 0 && list[i - 1].kind !== "blank" && !(piece.startsWith("- ") && /^(li|task)$/.test(list[i - 1].kind)) ? `\n${piece}` : piece };
  const item = /^(li|task|num)$/.test(l.kind);
  const tight = (item && piece.startsWith("- ")) || (picture && onlyRefs(line));
  return { from: l.to, to: l.to, insert: `${tight ? "\n" : "\n\n"}${piece}` };
}
