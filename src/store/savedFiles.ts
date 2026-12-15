// What has been saved of a page: "<card>.pdf" and "<card>.md" in the board's "Saved pages" folder,
// then "<card> (2).pdf" and on. A subfolder, so none of it is ever a card or an Inbox file.
// Imports nothing, so the MCP server can load it too.

import { nfc } from "./text";
export const SAVED_DIR = "Saved pages";

export type Saved = { pdf?: string; md?: string };

/** The newest saved files of the card whose md is `file`, among the names in the folder; undefined when none. */
export function savedFor(names: Iterable<string>, file: string): Saved | undefined {
  const stem = nfc(file.replace(/\.md$/, ""));
  const best: { pdf?: [number, string]; md?: [number, string] } = {};
  for (const name of names) {
    const m = /^(.*?)(?: \(([1-9]\d*)\))?\.(pdf|md)$/s.exec(name);
    if (!m || nfc(m[1]) !== stem) continue;
    const n = m[2] ? Number(m[2]) : 1;
    const ext = m[3] as "pdf" | "md";
    if (!best[ext] || n > best[ext][0]) best[ext] = [n, name];
  }
  return best.pdf || best.md ? { ...(best.pdf ? { pdf: best.pdf[1] } : {}), ...(best.md ? { md: best.md[1] } : {}) } : undefined;
}
