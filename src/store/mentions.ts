import { fold, linesOf, nfc } from "./text";
import { linksIn, type Wiki } from "./wiki";

// A page's headings, and the places other pages name a page without linking to it. Pure text.

export type Heading = { level: number; text: string; at: number };

/** Words of a heading as they read: links by their label, no emphasis marks. */
const plainWords = (s: string) =>
  s
    .replace(/\[\[([^[\]\n|]+)(?:\|([^[\]\n]+))?\]\]/g, (_m, a: string, b?: string) => b ?? a)
    .replace(/!?\[([^\]\n]*)\]\([^)\s]+\)/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .trim();

export function headingsIn(text: string): Heading[] {
  const out: Heading[] = [];
  for (const { line, at, code } of linesOf(text)) {
    const m = code ? null : /^(#{1,6})[ \t]+(.*?)[ \t\r]*$/.exec(line);
    if (m && m[2]) out.push({ level: m[1].length, text: plainWords(m[2]), at });
  }
  return out;
}

const slug = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

/** The heading `[[page#part]]` means: as written, else with signs and spaces aside. `a#b` means b. */
export function headingAt(text: string, part: string): Heading | null {
  const want = part.split("#").pop()!.trim();
  const list = headingsIn(text);
  return list.find((h) => fold(h.text) === fold(want)) ?? list.find((h) => slug(want) !== "" && slug(h.text) === slug(want)) ?? null;
}

const WORD = /[\p{L}\p{N}_]/u;
const ASCII = /[A-Za-z0-9_]/;

/** The ways a page is named in running text: its name, the name with spaces, its title. Short ones are only noise. */
function forms(name: string, title: string): string[] {
  const all = [name, name.replace(/[-_]+/g, " "), title].map((s) => nfc(s).trim());
  return [...new Set(all)].filter((s) => (/^[\x00-\x7f]*$/.test(s) ? s.length >= 3 : s.length >= 2)).sort((a, b) => b.length - a.length);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type Mention = { from: number; to: number; line: string };

/** Where `text` names the page outside links, code, addresses and file names. */
export function mentionsIn(text: string, name: string, title: string): Mention[] {
  const list = forms(name, title);
  if (list.length === 0) return [];
  const re = new RegExp(list.map(escape).join("|"), "giu");
  const links = linksIn(text);
  const out: Mention[] = [];
  for (const { line, at, code } of linesOf(text)) {
    if (code || /^#{1,6}[ \t]/.test(line)) continue;
    // What is no running text, blanked: code, links of every kind, addresses, paths.
    const bare = line
      .replace(/(`+)(?!`).+?(?<!`)\1(?!`)/g, (m) => " ".repeat(m.length))
      .replace(/!?\[[^\]\n]*\]\([^)\s]*\)/g, (m) => " ".repeat(m.length))
      .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, (m) => " ".repeat(m.length));
    for (const m of bare.matchAll(re)) {
      const [a, b] = [m.index, m.index + m[0].length];
      const [before, after] = [bare[a - 1] ?? " ", bare[b] ?? " "];
      if (before === "/" || before === "-" || after === "/" || after === "-" || /^\.[a-z0-9]{1,4}\b/i.test(bare.slice(b))) continue;
      if (WORD.test(before) && WORD.test(m[0][0])) continue;
      // "색-보정은": a Korean ending may follow the name; more Latin letters or digits may not.
      if (ASCII.test(after) && ASCII.test(m[0][m[0].length - 1])) continue;
      // In a table a link with words of its own would need a "|", which starts a new cell.
      if (line.includes("|") && nfc(m[0]) !== name) continue;
      const [from, to] = [at + a, at + b];
      if (links.some((l) => l.start < to && from < l.end)) continue;
      out.push({ from, to, line: line.trim() });
    }
  }
  return out;
}

/** Pages one may write that name `path` and do not link to it, each with its first such line. */
export function unlinked(wiki: Wiki, path: string): { path: string; line: string; count: number }[] {
  const page = wiki.pages.get(path);
  // A link with this name must mean this page.
  if (!page || page.access === "read" || path === "_index.md" || wiki.resolve(page.name) !== path) return [];
  const linked = new Set(wiki.backlinks(path));
  const out: { path: string; line: string; count: number }[] = [];
  for (const p of wiki.pages.values()) {
    if (p.path === path || p.access === "read" || p.path === "_index.md" || linked.has(p.path)) continue;
    const found = mentionsIn(p.text, page.name, page.title);
    if (found.length > 0) out.push({ path: p.path, line: found[0].line, count: found.length });
  }
  return out;
}

/** `text` with the first place that names the page made a link, reading as before. */
export function linkMention(text: string, name: string, title: string): string {
  const m = mentionsIn(text, name, title)[0];
  if (!m) return text;
  const said = text.slice(m.from, m.to);
  return `${text.slice(0, m.from)}[[${nfc(said) === name ? name : `${name}|${said}`}]]${text.slice(m.to)}`;
}
