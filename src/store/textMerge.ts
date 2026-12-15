// Merging a page's text line by line, and keeping its line endings. The user's side is `ours`: when
// both sides changed the same lines, ours stays and the other side's lines are handed back, never
// dropped in silence. No browser or node imports: the app and the MCP server both load it.

/** `at`: where `ours` begins in the merged text. */
export type Conflict = { ours: string; theirs: string; at: number };
/** Lines `start` to `end` of the old text are replaced by `lines`. */
type Hunk = { start: number; end: number; lines: string[] };

/** The lines of `s`, each with its newline; the last may have none. */
const split = (s: string): string[] => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Past this many line pairs the changed middle is taken as one block. */
const BIG = 16_000_000;

/** What turns `a` into `b`: the longest common run of lines stays. */
function diff(a: string[], b: string[]): Hunk[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const [n, m] = [a.length - head - tail, b.length - head - tail];
  if (n === 0 && m === 0) return [];
  const whole = [{ start: head, end: head + n, lines: b.slice(head, head + m) }];
  if (n === 0 || m === 0 || n * m > BIG) return whole;
  // len[i][j]: common lines of a's middle from i and b's from j.
  const w = m + 1;
  const len = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[head + i] === b[head + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
  }
  const out: Hunk[] = [];
  let open: Hunk | null = null;
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[head + i] === b[head + j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) out.push((open = { start: head + i, end: head + i, lines: [] }));
    if (j >= m || (i < n && len[(i + 1) * w + j] >= len[i * w + j + 1])) open.end = head + ++i;
    else open.lines.push(b[head + j++]);
  }
  return out;
}

/** `base` lines `from` to `to` with one side's hunks, all inside that range, applied. */
function applied(base: string[], from: number, to: number, hunks: Hunk[]): string {
  let out = "";
  let at = from;
  for (const h of hunks) {
    out += base.slice(at, h.start).join("") + h.lines.join("");
    at = h.end;
  }
  return out + base.slice(at, to).join("");
}

export function merge3(base: string, ours: string, theirs: string): { text: string; conflicts: Conflict[] } {
  const ends = (s: string) => s === "" || s.endsWith("\n");
  const end = ends(ours) !== ends(base) ? ends(ours) : ends(theirs);
  const full = (s: string) => split(ends(s) ? s : `${s}\n`);
  const b = full(base);
  const all = [...diff(b, full(ours)).map((h) => ({ ...h, side: 0 })), ...diff(b, full(theirs)).map((h) => ({ ...h, side: 1 }))].sort(
    (x, y) => x.start - y.start || x.end - y.end || x.side - y.side,
  );
  const clusters: { start: number; end: number; hunks: typeof all }[] = [];
  for (const h of all) {
    const last = clusters[clusters.length - 1];
    if (last && h.start < last.end && last.start < h.end) {
      last.end = Math.max(last.end, h.end);
      last.hunks.push(h);
    } else clusters.push({ start: h.start, end: h.end, hunks: [h] });
  }
  const conflicts: Conflict[] = [];
  let text = "";
  let at = 0;
  let before: { start: number; end: number; out: string } | null = null;
  for (const c of clusters) {
    const mine = c.hunks.filter((h) => h.side === 0);
    const other = c.hunks.filter((h) => h.side === 1);
    const [o, t] = [applied(b, c.start, c.end, mine), applied(b, c.start, c.end, other)];
    const out = mine.length ? o : t;
    text += b.slice(at, c.start).join("");
    if (mine.length && other.length && o !== t) conflicts.push({ ours: o, theirs: t, at: text.length });
    // The same lines added by both at one place go in once.
    if (!(before && before.start === c.start && before.end === c.end && before.out === out)) text += out;
    before = { start: c.start, end: c.end, out };
    at = c.end;
  }
  text += b.slice(at).join("");
  if (!end && text.endsWith("\n")) text = text.slice(0, -1);
  return { text, conflicts };
}

/** The changes that turn `a` into `b`, by whole lines, as offsets into `a` in order. */
export function lineChanges(a: string, b: string): { from: number; to: number; insert: string }[] {
  const lines = split(a);
  const at: number[] = [0];
  for (const l of lines) at.push(at[at.length - 1] + l.length);
  return diff(lines, split(b)).map((h) => ({ from: at[h.start], to: at[h.end], insert: h.lines.join("") }));
}

/** Contents and endings of a text's lines, whatever newlines it uses. */
function ended(s: string): { text: string; end: string }[] {
  const parts = s.split(/(\r\n|\r|\n)/);
  const out: { text: string; end: string }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    if (i === parts.length - 1 && parts[i] === "") break;
    out.push({ text: parts[i], end: parts[i + 1] ?? "" });
  }
  return out;
}

/**
 * `edited` (the editor's text, "\n" newlines) as it is saved: a line the edit did not touch is
 * written exactly as `original` had it, so an edit changes only the edited lines.
 */
export function keepEndings(original: string, edited: string): string {
  const was = ended(original);
  const now = ended(edited);
  const count = new Map<string, number>();
  for (const l of was) if (l.end) count.set(l.end, (count.get(l.end) ?? 0) + 1);
  const usual = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "\n";
  const hunks = diff(was.map((l) => l.text), now.map((l) => l.text));
  const ends: string[] = [];
  let i = 0; // in was
  let j = 0; // in now
  for (const h of [...hunks, { start: was.length, end: was.length, lines: [] }]) {
    for (; i < h.start; i++, j++) ends.push(was[i].end || usual);
    for (let k = 0; k < h.lines.length; k++, j++) ends.push((h.start + k < h.end && was[h.start + k].end) || usual);
    i = h.end;
  }
  const out = now.map((l, k) => l.text + (k === now.length - 1 && !l.end ? "" : ends[k])).join("");
  // A lone "\r" before a blank line's "\n" would read as one ending and lose the line: then the words win over the endings.
  return out.replace(/\r\n?/g, "\n") === edited ? out : edited;
}
