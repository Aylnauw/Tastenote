import type { Wiki } from "./wiki";
import { linesOf } from "./text";

// Ideas: tasks of one ordinary page of the wiki, newest first. "- [ ] words (2026-12-15)". Whatever
// else the page holds (headings, notes, tasks without a date) stays as it is.

export const IDEAS_NAME = "Ideas";
export const IDEAS_FOLDER = "me";
export const IDEAS_SUMMARY = "ideas to try, newest first";

export type Idea = {
  text: string;
  /** "" for one written without a date. */
  date: string;
  done: boolean;
  /** Its line as it is in the file; with `nth`, which of the lines that read the same. */
  line: string;
  nth: number;
};

const TASK = /^[-*+] \[([ xX])\] +(.*?)\s*$/;
const DATE = / *\((\d{4}-\d{2}-\d{2})\)$/;

/** Each task at the start of a line, outside code, with its place among the lines. */
function found(text: string): (Idea & { at: number })[] {
  const out: (Idea & { at: number })[] = [];
  const seen = new Map<string, number>();
  for (const { line, n: at, code } of linesOf(text)) {
    const m = code ? null : TASK.exec(line);
    if (!m || m[2].trim() === "") continue;
    const nth = seen.get(line) ?? 0;
    seen.set(line, nth + 1);
    const date = DATE.exec(m[2])?.[1] ?? "";
    out.push({ text: m[2].replace(DATE, ""), date, done: m[1] !== " ", line, nth, at });
  }
  return out;
}

export const ideasIn = (text: string): Idea[] => found(text).map(({ at: _, ...i }) => i);

const flat = (s: string) => s.trim().replace(/\s*\n+\s*/g, " ");
const lineOf = (idea: { text: string; date: string; done: boolean }) => `- [${idea.done ? "x" : " "}] ${idea.text}${idea.date ? ` (${idea.date})` : ""}`;

/** The page with one more idea, over the others; under the text of a page without any. */
export function addIdea(text: string, idea: string, date: string): string {
  const line = lineOf({ text: flat(idea), date, done: false });
  const first = found(text)[0];
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  if (!first) return `${text}${text === "" || text.endsWith("\n") ? "" : eol}${text.trim() === "" || /\n\r?\n$/.test(text) ? "" : eol}${line}${eol}`;
  const lines = text.split("\n");
  lines.splice(first.at, 0, `${line}${eol === "\r\n" ? "\r" : ""}`);
  return lines.join("\n");
}

/** How many lines from `at` are that item: its own, and what is indented under it. */
function size(lines: string[], at: number): number {
  let end = at + 1;
  for (let i = end; i < lines.length; i++) {
    if (/^(\t| {2,})\s*\S/.test(lines[i])) end = i + 1;
    else if (lines[i].trim() !== "") break;
  }
  return end - at;
}

/** The page with that idea changed, or without it and what is under it (null). Unchanged when the line is no longer there. */
export function changeIdea(text: string, idea: Pick<Idea, "line" | "nth">, to: { done?: boolean; text?: string } | null): string {
  const it = found(text).find((i) => i.line === idea.line && i.nth === idea.nth);
  if (!it) return text;
  const lines = text.split("\n");
  if (to === null) lines.splice(it.at, size(lines, it.at));
  else {
    const words = to.text === undefined ? it.text : flat(to.text) || it.text;
    // Only what is asked for changes: the marker and anything odd about the line stay.
    let line = it.line;
    if (to.done !== undefined) line = line.replace(/^([-*+] \[)[ xX]/, `$1${to.done ? "x" : " "}`);
    if (words !== it.text) line = `${/^[-*+] \[.\] +/.exec(line)![0]}${words}${it.date ? ` (${it.date})` : ""}${line.endsWith("\r") ? "\r" : ""}`;
    lines[it.at] = line;
  }
  return lines.join("\n");
}

/** The same idea after `changeIdea`: the one on its line, in the text that gave. Null when it was not there. */
export function ideaAfter(before: string, after: string, idea: Pick<Idea, "line" | "nth">): Pick<Idea, "line" | "nth"> | null {
  const it = found(before).find((i) => i.line === idea.line && i.nth === idea.nth);
  const now = it && found(after).find((i) => i.at === it.at);
  return now ? { line: now.line, nth: now.nth } : null;
}

export const hasIdea = (text: string, idea: Pick<Idea, "line" | "nth">): boolean => found(text).some((i) => i.line === idea.line && i.nth === idea.nth);

/** Where the ideas are: the page of that name, or null before the first one. */
export function ideasPath(wiki: Wiki): string | null {
  const own = `wiki/${IDEAS_FOLDER}/${IDEAS_NAME}.md`;
  if (wiki.pages.has(own)) return own;
  const named = wiki.resolve(IDEAS_NAME);
  return named && wiki.pages.get(named)?.access === "edit" ? named : null;
}
