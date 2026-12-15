import type { MediaData } from "../board/types";

const VIDEO_EXT = new Set(["mp4", "mov", "m4v", "webm", "mkv", "avi"]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "tif", "tiff"]);
export const AUDIO_EXT = new Set(["mp3", "m4a", "wav", "aac", "aiff", "aif", "flac", "opus", "ogg"]);
/** An audio card is wide and low (280×64), whatever its file. */
export const AUDIO_TW = 280;
export const AUDIO_AR = 64 / AUDIO_TW;
const NAME_MAX = 80;

/** Kind from the extension; null for anything Tastenote does not take (including .md). */
export function kindOf(file: string): MediaData["kind"] | null {
  const dot = file.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = file.slice(dot + 1).toLowerCase();
  if (VIDEO_EXT.has(ext)) return "Video";
  if (AUDIO_EXT.has(ext)) return "Audio";
  if (IMAGE_EXT.has(ext)) return "Image";
  if (ext === "psd") return "PSD";
  if (ext === "ai") return "AI";
  return null;
}

/** Local date as YYYY-MM-DD. */
export function today(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** `<domain>-<path summary>.md`, not in `taken`; a clash gets -2, -3. */
export function linkMdName(url: string, taken: Set<string>): string {
  let host = "link";
  const parts: string[] = [];
  try {
    const u = new URL(url);
    host = u.hostname.replace(/^www\./, "");
    for (const seg of u.pathname.split("/")) {
      try { parts.push(decodeURIComponent(seg)); } catch { parts.push(seg); }
    }
    const v = u.searchParams.get("v");
    if (v) parts.push(v);
  } catch {
    host = url;
  }
  const clean = (s: string) => s.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  const base = clean([host, ...parts].filter((s) => s !== "").join("-")).slice(0, NAME_MAX).replace(/-+$/, "") || "link";
  let name = `${base}.md`;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}.md`;
  return name;
}

/** Names the skipped files ("" for an item without a name, e.g. an image that could not be saved). */
export function skippedText(names: string[]): string {
  const [a, b] = names.map((n) => (n === "" ? "1 item" : n));
  const list = names.length === 1 ? a : names.length === 2 ? `${a} and ${b}` : `${a}, ${b} and ${names.length - 2} more`;
  return `Skipped ${list}. Tastenote takes video, sound, images, PSD and AI.`;
}
