// How a page's markdown is shown while it stays markdown: which line is what, and which characters
// are markup to hide. Offsets only; nothing here changes a page. The wiki's pages are plain
// (headings, lists, links, a table now and then), so lines are read one by one.

export type LineKind = "h1" | "h2" | "h3" | "h4" | "meta" | "li" | "task" | "num" | "quote" | "hr" | "fence" | "code" | "table" | "p" | "blank";
/** `marker`: how many characters at `from + indent` are markup ("## ", "- "). */
export type Line = { kind: LineKind; from: number; to: number; indent: number; marker: number; checked?: boolean };

const META = /^(Summary|Sources|Last updated|요약|출처|마지막 갱신):/;
const ROW = /^\s*\|.*\|\s*$/;
const RULE = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/;

export function lines(text: string): Line[] {
  const raw = text.split("\n");
  const out: Line[] = [];
  let fence: string | null = null;
  // The header block: the lines under the title, before the first section.
  let head = true;
  let from = 0;
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i].replace(/\r$/, "");
    // A byte-order mark counts as indent: trimStart takes it, and offsets stay the file's.
    const indent = s.length - s.trimStart().length;
    const body = s.slice(indent);
    const line: Line = { kind: "p", from, to: from + raw[i].length, indent, marker: 0 };
    from = line.to + 1;
    out.push(line);
    const mark = /^(`{3,}|~{3,})/.exec(body)?.[1];
    if (fence !== null) {
      const closes = mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && body.trim() === mark;
      line.kind = closes ? "fence" : "code";
      if (closes) fence = null;
      continue;
    }
    let m: RegExpExecArray | null;
    if (mark !== undefined) {
      line.kind = "fence";
      fence = mark;
    } else if (body === "") line.kind = "blank";
    else if (out[i - 1]?.kind === "table" && ROW.test(s)) line.kind = "table";
    else if (ROW.test(s) && RULE.test(raw[i + 1]?.replace(/\r$/, "") ?? "")) line.kind = "table";
    else if ((m = /^(#{1,6})[ \t]+/.exec(body))) {
      line.kind = `h${Math.min(m[1].length, 4)}` as LineKind;
      line.marker = m[0].length;
      if (m[1].length > 1) head = false;
    } else if (/^(-{3,}|\*{3,}|_{3,})$/.test(body.trim())) line.kind = "hr";
    else if ((m = /^[-*+][ \t]+\[([ xX])\][ \t]+/.exec(body))) Object.assign(line, { kind: "task", marker: m[0].length, checked: m[1] !== " " });
    else if ((m = /^[-*+][ \t]+/.exec(body))) Object.assign(line, { kind: "li", marker: m[0].length });
    else if ((m = /^\d+[.)][ \t]+/.exec(body))) Object.assign(line, { kind: "num", marker: m[0].length });
    else if ((m = /^>[ \t]?/.exec(body))) Object.assign(line, { kind: "quote", marker: m[0].length });
    else if (head && META.test(body)) line.kind = "meta";
  }
  return out;
}

export type Table = { from: number; to: number; rows: string[][] };

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));

export function tables(list: Line[], text: string): Table[] {
  const out: Table[] = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i].kind !== "table") continue;
    let j = i;
    while (list[j + 1]?.kind === "table") j++;
    const rows = list.slice(i, j + 1).map((l) => text.slice(l.from, l.to).replace(/\r$/, ""));
    out.push({ from: list[i].from, to: list[j].to, rows: rows.filter((_, k) => k !== 1).map(cells) });
    i = j;
  }
  return out;
}

export type Span = { kind: "strong" | "em" | "code" | "strike" | "wiki" | "link" | "ref"; from: number; to: number; hide: [number, number][]; target?: string; part?: string; url?: string; label?: string };

/** The inline markup of one line. Nothing inside code is markup; emphasis may hold links. */
export function spans(line: string): Span[] {
  const out: Span[] = [];
  // Characters already spoken for: code, and a link's address.
  const taken = new Array<boolean>(line.length).fill(false);
  const free = (a: number, b: number) => !taken.slice(a, b).some(Boolean);
  const take = (a: number, b: number) => taken.fill(true, a, b);
  const each = (re: RegExp, f: (m: RegExpExecArray, from: number, to: number) => void) => {
    for (const m of line.matchAll(re)) f(m as RegExpExecArray, m.index, m.index + m[0].length);
  };
  each(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (m, from, to) => {
    const n = m[1].length;
    out.push({ kind: "code", from, to, hide: [[from, from + n], [to - n, to]] });
    take(from, to);
  });
  each(/\[\[([^[\]\n]+)\]\]/g, (m, from, to) => {
    if (!free(from, to)) return;
    const bar = m[1].indexOf("|");
    const [target, ...parts] = m[1].split("|")[0].split("#").map((x) => x.trim());
    if (!target) return;
    out.push({ kind: "wiki", from, to, target, ...(parts.length > 0 && parts.join("") !== "" ? { part: parts.join("#") } : {}), hide: [[from, from + 2 + (bar < 0 ? 0 : bar + 1)], [to - 2, to]] });
    take(from, to);
  });
  // A card of a board (src/store/refLinks.ts): drawn whole, so nothing of it is hidden here.
  each(/!\[([^\]\n]*)\]\((tastenote:\/\/[^)\s]+)\)/gi, (m, from, to) => {
    if (!free(from, to)) return;
    out.push({ kind: "ref", from, to, url: m[2], label: m[1], hide: [] });
    take(from, to);
  });
  each(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, from, to) => {
    if (!free(from, to)) return;
    out.push({ kind: "link", from, to, url: m[2], hide: [[from, from + 1], [from + 1 + m[1].length, to]] });
    take(from, to);
  });
  const pairs: [Span["kind"], RegExp, number][] = [
    ["strong", /\*\*(?=\S)(.+?)(?<=\S)\*\*/g, 2],
    ["strong", /(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, 2],
    ["strike", /~~(?=\S)(.+?)(?<=\S)~~/g, 2],
    ["em", /(?<![*\p{L}\p{N}])\*(?![\s*])(.+?)(?<![\s*])\*(?![*\p{L}\p{N}])/gu, 1],
    ["em", /(?<![\p{L}\p{N}_])_(?![\s_])(.+?)(?<![\s_])_(?![\p{L}\p{N}_])/gu, 1],
  ];
  for (const [kind, re, n] of pairs) {
    each(re, (_m, from, to) => {
      if (!free(from, from + n) || !free(to - n, to)) return;
      out.push({ kind, from, to, hide: [[from, from + n], [to - n, to]] });
      take(from, from + n);
      take(to - n, to);
    });
  }
  return out.sort((a, b) => a.from - b.from || b.to - a.to);
}
