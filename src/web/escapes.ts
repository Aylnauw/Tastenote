// In the saved text's reader, markdown's escapes show as the character they stand for: "\<" as "<".
// Only on screen; the file keeps them. Code keeps every backslash.

/** Where an escaping backslash sits in `text`: one before ASCII punctuation, outside code. */
export function escapesIn(text: string): number[] {
  const out: number[] = [];
  let fence: string | null = null;
  let at = 0;
  for (const line of text.split("\n")) {
    const mark = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    } else if (mark) fence = mark;
    else {
      // A code span, or an escape.
      for (const m of line.matchAll(/(`+)[\s\S]*?\1|\\[!-/:-@[-`{-~]/g)) if (m[0].startsWith("\\")) out.push(at + m.index);
    }
    at += line.length + 1;
  }
  return out;
}
