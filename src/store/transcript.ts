// What is said in a card's video or sound: "<card>.md" in the board's "Transcripts" folder, then
// "<card> (2).md" and on; the newest is shown. A subfolder, so none of it is ever a card or an
// Inbox file, and the history keeps it like any md. Imports only savedFiles, so the MCP server
// loads it too.

import { savedFor } from "./savedFiles";

export const TRANSCRIPTS_DIR = "Transcripts";

export const LANGUAGES = [
  { id: "en-US", name: "English" },
  { id: "ko-KR", name: "Korean" },
] as const;
export type Language = (typeof LANGUAGES)[number]["id"];
export const isLanguage = (v: unknown): v is Language => LANGUAGES.some((l) => l.id === v);
export const languageName = (id: string) => LANGUAGES.find((l) => l.id === id)?.name ?? id;

/** Times are seconds on the player's clock. */
export type Line = { s: number; e: number; text: string };
export type Transcript = { of: string; language: Language; made: string; by: "user" | "claude"; lines: Line[] };

/** "0:01.20", "1:02:03.40" from one hour. */
export function stamp(seconds: number): string {
  const all = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(all / 360_000);
  const m = Math.floor((all % 360_000) / 6000);
  const s = ((all % 6000) / 100).toFixed(2).padStart(5, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const unstamp = (text: string) => text.split(":").reduce((n, part) => n * 60 + Number(part), 0);
const lineText = (l: Line) => `[${stamp(l.s)} - ${stamp(l.e)}] ${l.text.replace(/\s+/g, " ").trim()}\n`;

export function stringifyTranscript(t: Transcript): string {
  const head = (["of", "language", "made", "by"] as const).map((k) => `${k}: ${JSON.stringify(t[k])}\n`).join("");
  return `---\n${head}---\n${t.lines.map(lineText).join("")}`;
}

const TIME = String.raw`(?:\d+:)?\d{1,2}:\d{2}(?:\.\d+)?`;
const LINE = new RegExp(String.raw`^\[(${TIME}) - (${TIME})\] (.*)$`);

/** Null for anything that is not wholly a transcript: it is never rewritten, only left alone. */
export function parseTranscript(text: string): Transcript | null {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!m) return null;
  const head: Record<string, unknown> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^(of|language|made|by): (".*")$/.exec(line);
    if (!kv) continue;
    try {
      head[kv[1]] = JSON.parse(kv[2]);
    } catch {
      return null;
    }
  }
  const { of, language, made, by } = head;
  if (typeof of !== "string" || !isLanguage(language) || typeof made !== "string" || (by !== "user" && by !== "claude")) return null;
  const lines: Line[] = [];
  for (const row of m[2].split(/\r?\n/)) {
    if (row.trim() === "") continue;
    const l = LINE.exec(row);
    if (!l) return null;
    lines.push({ s: unstamp(l[1]), e: unstamp(l[2]), text: l[3] });
  }
  return { of, language, made, by, lines };
}

/** The newest transcript of the card whose file is `file`, among the names in the folder. */
export const transcriptName = (names: Iterable<string>, file: string): string | undefined => savedFor(names, file)?.md;

/** At most this much goes to Claude in one answer. */
export const MOST_TEXT = 60_000;

/** The lines heard between `from` and `to`, up to `max` characters; `next`: where to ask on from. */
export function sliceTranscript(t: Transcript, from = 0, to = Infinity, max = MOST_TEXT): { text: string; next: number | null } {
  let text = "";
  for (const l of t.lines) {
    if (l.e <= from || l.s >= to) continue;
    const row = lineText(l);
    // One line always goes, so asking on always moves.
    if (text && text.length + row.length > max) return { text, next: l.s };
    text += row.slice(0, max);
  }
  return { text, next: null };
}

/** Why a transcript could not be made, in the app's words. `language`: the one asked for. */
export function speechWords(code: string, language: Language = "en-US"): string {
  switch (code) {
    case "no-sound":
      return "There is no sound in this file.";
    case "no-speech":
      return "No speech found. If it is in another language, try that one.";
    case "language":
      return `${languageName(language)} is not on this Mac yet.`;
    case "missing":
      return "The file is missing.";
    case "unreadable":
      return "The file could not be read. It may be damaged.";
    case "tools":
      return "This file type needs ffmpeg. Install it with: brew install ffmpeg";
    case "old":
      return "Transcripts need macOS 26 or later.";
    case "unsupported":
      return `${languageName(language)} speech is not supported on this Mac.`;
    case "offline":
      return "The download needs the internet. Check the connection and try again.";
    case "cancelled":
      return "Cancelled.";
    default:
      return "The transcript could not be made.";
  }
}
