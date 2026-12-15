import { linesOf, nfc } from "./text";
import { linksIn } from "./wiki";

// A card of a board on a page of the wiki: ![name](tastenote://Board/file). A standard markdown
// picture with an address of its own, so other programs see a picture and the wiki's lint sees no
// broken link. [name](tastenote://Board) leads to a board. Shared with the MCP server.

export const REF_SCHEME = "tastenote://";

const hex = (c: string) => [...new TextEncoder().encode(c)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`).join("");
/** Letters of any script stay readable; whatever markdown or an address could trip over is coded. */
const code = (s: string) => nfc(s).replace(/[^\p{L}\p{N}._~-]/gu, hex);
const decode = (s: string): string | null => {
  try {
    return decodeURIComponent(s).normalize("NFC");
  } catch {
    return null;
  }
};

export type RefTarget = { board: string; file: string | null };

export const refUrl = (board: string, file?: string | null): string => `${REF_SCHEME}${code(board)}${file ? `/${code(file)}` : ""}`;

/** The board, and the card's file, an address means; null when it is no such address. */
export function parseRefUrl(url: string): RefTarget | null {
  if (!url.toLowerCase().startsWith(REF_SCHEME)) return null;
  const [b, f, ...rest] = url.slice(REF_SCHEME.length).split("/");
  const [board, file] = [decode(b), f ? decode(f) : null];
  // Names, never paths: nothing here may lead out of a board's folder.
  const name = (s: string) => s !== "" && !s.startsWith(".") && !/[/\\\0]/.test(s);
  if (board === null || !name(board) || rest.length > 0) return null;
  if (f && (file === null || !name(file))) return null;
  return { board, file };
}

/** A name as a label: no brackets or line breaks, which would end it early. */
const label = (s: string) => nfc(s).replace(/\[/g, "(").replace(/\]/g, ")").replace(/[\s|`]+/g, " ").trim();

/** The text that shows card `file` of `board`. */
export const refText = (board: string, file: string, name = file.replace(/\.md$/, "")): string => `![${label(name)}](${refUrl(board, file)})`;
/** The text that links to a board. */
export const boardLink = (board: string): string => `[${label(board)}](${refUrl(board)})`;

export type Ref = RefTarget & { label: string; picture: boolean; start: number; end: number };

const REF = /(!?)\[([^\]\n]*)\]\((tastenote:\/\/[^)\s]+)\)/gi;

/** Every reference of a page, outside code. */
export function refsIn(text: string): Ref[] {
  if (!/tastenote:\/\//i.test(text)) return [];
  const out: Ref[] = [];
  for (const { line, at, code } of linesOf(text)) {
    if (code) continue;
    const quoted = [...line.matchAll(/(`+)(?!`).+?(?<!`)\1(?!`)/g)].map((m) => [m.index, m.index + m[0].length]);
    for (const m of line.matchAll(REF)) {
      const to = quoted.some(([a, b]) => a <= m.index && m.index < b) ? null : parseRefUrl(m[3]);
      if (to) out.push({ ...to, label: m[2], picture: m[1] === "!", start: at + m.index, end: at + m.index + m[0].length });
    }
  }
  return out;
}

const same = (a: string, b: string) => nfc(a) === nfc(b);

/** Every reference to board `from` in `text`, pointed at `to`. A label that was the board's name goes along. */
export function renameRefBoard(text: string, from: string, to: string): string {
  let out = "";
  let at = 0;
  for (const r of refsIn(text)) {
    if (!same(r.board, from)) continue;
    const name = !r.file && r.label === label(from) ? label(to) : r.label;
    out += `${text.slice(at, r.start)}${r.picture ? "!" : ""}[${name}](${refUrl(to, r.file)})`;
    at = r.end;
  }
  return out + text.slice(at);
}

/** Pages that show or link card `file` of `board` (any of the board's with no file), in path order. */
export function pagesWith(pages: Iterable<{ path: string; text: string }>, board: string, file?: string): string[] {
  const out: string[] = [];
  for (const p of pages) if (refsIn(p.text).some((r) => same(r.board, board) && (file === undefined || (r.file !== null && same(r.file, file))))) out.push(p.path);
  return out;
}

/** Whether `s` holds nothing but pictures of cards (and no page links). */
export const onlyRefs = (s: string): boolean => {
  const refs = refsIn(s).filter((r) => r.picture);
  return refs.length > 0 && linksIn(s).length === 0 && refs.reduceRight((t, r) => t.slice(0, r.start) + t.slice(r.end), s).trim() === "";
};
