// Small things every reader of names and pages needs. Pure text; shared with the MCP server.

/** One Unicode form: a Mac's disk may hand out Korean names in pieces (NFD). */
export const nfc = (s: string): string => s.normalize("NFC");
/** For comparing and searching: one Unicode form, any case. */
export const fold = (s: string): string => nfc(s).toLowerCase();

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Each line of a page with where it starts and its number; `code`: it is in a code block (its fences included). */
export function* linesOf(text: string): Generator<{ line: string; at: number; n: number; code: boolean }> {
  let fence: string | null = null;
  let at = 0;
  let n = 0;
  for (const line of text.split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    // Closed by the same character, at least as long, with nothing after it.
    const closes = fence !== null && mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark;
    yield { line, at, n, code: fence !== null || mark !== undefined };
    if (closes) fence = null;
    else if (fence === null && mark) fence = mark;
    at += line.length + 1;
    n++;
  }
}
