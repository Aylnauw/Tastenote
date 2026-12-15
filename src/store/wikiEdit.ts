import { linksIn, nameKey, pageName, type Wiki } from "./wiki";

// What Tastenote writes into the wiki besides what is typed: a new page, its line in _index.md, and
// a renamed page's links. Pure text to text, for the app and the MCP server alike.

const EOL = (text: string) => (/\r\n/.test(text) ? "\r\n" : "\n");

/** A page as the wiki's `_schema.md` wants it to start. `rest`: what follows the header. */
export const newPage = (title: string, date: string, { summary = "", sources = "", body = "" } = {}): string =>
  `# ${title}\n\nSummary: ${summary}\nSources: ${sources}\nLast updated: ${date}\n${body ? `\n${body.replace(/\n*$/, "")}\n` : ""}`;

export const lineFor = (name: string, about: string): string => `- [[${name}]]${about ? `: ${about}` : ""}`;
export const headingFor = (folder: string): string => {
  const words = folder.replace(/-/g, " ");
  return `## ${words[0].toUpperCase()}${words.slice(1)} (\`wiki/${folder}/\`)`;
};

/** `index` with one line for page `name`, last under the heading that names `wiki/<folder>/`. */
export function indexLine(index: string, folder: string, name: string, about: string): string {
  const eol = EOL(index);
  const lines = index.split(/\r?\n/);
  const bare = index.split("\n");
  const line = lineFor(name, about);
  const head = lines.findIndex((l) => /^#{2,6}\s/.test(l) && l.includes(`\`wiki/${folder}/\``));
  if (head < 0) return `${index}${index === "" || index.endsWith("\n") ? "" : eol}${index === "" ? "" : eol}${headingFor(folder)}${eol}${line}${eol}`;
  let end = lines.findIndex((l, i) => i > head && /^#{1,6}\s/.test(l));
  if (end < 0) end = lines.length;
  let at = head;
  // The last line of the list, or of an item that runs on.
  for (let i = head + 1; i < end; i++) if (/^\s*[-*+]\s|^\s+\S/.test(lines[i])) at = i;
  // After line `at`, whose own ending is kept; the last line of a file may have none.
  const before = bare.slice(0, at + 1).join("\n");
  const rest = bare.slice(at + 1);
  return rest.length === 0 ? `${before}${eol}${line}` : `${before}\n${line}${eol === "\r\n" ? "\r" : ""}\n${rest.join("\n")}`;
}

/** `index` without `line` (and `heading`, when it was made for it and holds nothing else). Unchanged when the line is not there as it was. */
export function dropIndexLine(index: string, line: string, heading?: string): string {
  const raw = index.split("\n");
  const is = (l: string | undefined, want: string) => l?.replace(/\r$/, "") === want;
  const at = raw.findIndex((l) => is(l, line));
  if (at < 0) return index;
  if (heading !== undefined && is(raw[at - 1], heading) && (raw[at + 1] === undefined || raw[at + 1].trim() === "")) {
    const from = at >= 2 && raw[at - 2].trim() === "" ? at - 2 : at - 1;
    return [...raw.slice(0, from), ...raw.slice(at + 1)].join("\n");
  }
  return [...raw.slice(0, at), ...raw.slice(at + 1)].join("\n");
}

/** The line of `index` that is page `name`'s own: "- [[name]]…", with nothing indented under it. */
function ownLine(lines: string[], folder: string, name: string): number {
  const head = lines.findIndex((l) => /^#{2,6}\s/.test(l) && l.includes(`\`wiki/${folder}/\``));
  if (head < 0) return -1;
  for (let i = head + 1; i < lines.length && !/^#{1,6}\s/.test(lines[i]); i++) {
    const m = /^[-*+] \[\[([^[\]|#\n]+)/.exec(lines[i]);
    if (m && nameKey(m[1].trim()) === nameKey(name)) return /^\s+\S/.test(lines[i + 1] ?? "") ? -1 : i;
  }
  return -1;
}

/** `index` with page `name`'s line under the heading of another folder, as written; unchanged when it has no line of its own. */
export function moveIndexLine(index: string, name: string, from: string, to: string): string {
  const raw = index.split("\n");
  const at = ownLine(raw.map((l) => l.replace(/\r$/, "")), from, name);
  if (at < 0) return index;
  const line = raw[at].replace(/\r$/, "");
  const made = indexLine(raw.filter((_, i) => i !== at).join("\n"), to, name, "\0");
  return made.replace(lineFor(name, "\0"), () => line);
}

/** `index` without page `name`'s own line. */
export function cutIndexLine(index: string, name: string, folder: string): string {
  const raw = index.split("\n");
  const at = ownLine(raw.map((l) => l.replace(/\r$/, "")), folder, name);
  return at < 0 ? index : raw.filter((_, i) => i !== at).join("\n");
}

/** The folder of a page under wiki/, as the index's headings name it. */
export const folderOf = (path: string): string => path.split("/").slice(1, -1).join("/");

/** What the history calls edits to these pages. */
export const editMessage = (paths: string[]): string => {
  const names = [...new Set(paths.filter((p) => p !== "_index.md" || paths.length === 1).map(pageName))];
  return `Edit ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more page${names.length > 2 ? "s" : ""}` : ""}`;
};

/** Any words as a name a page can have: the first line, without what a file name or a link cannot hold. */
export const pageNameFrom = (words: string): string => {
  const line = cleanName(words.split("\n")[0].replace(/[\\/:[\]|#^*?"<>]+/g, " ").replace(/\s+/g, " ")).replace(/^\.+/, "").trim();
  return [...line].slice(0, 60).join("").trim();
};

/** A typed name as a page's: trimmed, NFC, without ".md". */
export const cleanName = (raw: string): string => raw.trim().replace(/\.md$/i, "").trim().normalize("NFC");

/** Why `raw` cannot be a page's name, or null. `self`: the page being renamed, whose own name is free. */
export function nameProblem(raw: string, wiki: Wiki, self?: string): string | null {
  const name = cleanName(raw);
  if (name === "") return "Type a name.";
  if (/[/\\:[\]|#\x00-\x1f]/.test(name)) return "A name can't have / \\ : [ ] | or #.";
  if (name.startsWith(".")) return "A name can't start with a dot.";
  if (new TextEncoder().encode(name).length > 240) return "That name is too long.";
  const had = wiki.resolve(name);
  if (had !== null && had !== self && (had.startsWith("wiki/") || !had.includes("/"))) return "There is already a page with this name.";
  return null;
}

/** Every link to `from` in `text`, pointed at `to`. Labels, parts and code stay. */
export function renameLinks(text: string, from: string, to: string): string {
  const key = nameKey(from);
  let out = "";
  let at = 0;
  for (const l of linksIn(text)) {
    if (nameKey(l.target) !== key) continue;
    const inner = text.slice(l.start + 2, l.end - 2);
    const rest = inner.slice(inner.search(/[|#]|$/));
    out += `${text.slice(at, l.start)}[[${to}${rest}]]`;
    at = l.end;
  }
  return out + text.slice(at);
}

export type RenamePlan = { from: string; to: string; oldName: string; newName: string; pages: string[]; links: number; left: number };

/** What renaming page `from`, or moving it to `folder`, changes: `links` in `pages`; `left`: old names that stay in log, history and sources. */
export function planRename(wiki: Wiki, from: string, raw: string, folder?: string): RenamePlan {
  const newName = cleanName(raw);
  const plan: RenamePlan = { from, to: `${folder === undefined ? from.slice(0, from.lastIndexOf("/") + 1) : `wiki/${folder}${folder ? "/" : ""}`}${newName}.md`, oldName: wiki.pages.get(from)!.name, newName, pages: [], links: 0, left: 0 };
  for (const p of wiki.pages.values()) {
    const n = p.links.filter((t) => wiki.resolve(t) === from).length;
    if (n === 0) continue;
    if (p.access === "read") plan.left += n;
    else {
      plan.links += n;
      plan.pages.push(p.path);
    }
  }
  return plan;
}
