// What the user reads about media downloads, and the sizes and choices behind it. Pure.

import type { Format, Have, Item, Problem } from "./host";

export const BIG = 2 * 1024 ** 3;

/** "48 MB", "3.4 GB": rounder than a file's size in the panel, as these are estimates. */
export function sizeText(bytes: number): string {
  const short = (n: number) => String(Number(n.toFixed(n < 10 ? 1 : 0)));
  if (bytes < 999_500) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return bytes < 999_500_000 ? `${short(bytes / 1e6)} MB` : `${short(bytes / 1e9)} GB`;
}
export const FIRST_RES = 1080;

export const isSound = (f: Format) => f === "mp3" || f === "m4a" || f === "wav" || f === "audio";

export const VIDEO_FORMATS: [Format, string][] = [["mp4", "MP4"], ["mov", "MOV"], ["video", "Original"]];
export const SOUND_FORMATS: [Format, string][] = [["mp3", "MP3"], ["m4a", "M4A"], ["wav", "WAV"], ["audio", "Original"]];

/** The size yt-dlp is likely to fetch, when the page says. */
export function expectedBytes(item: Item, format: Format, res: number | null): number | null {
  if (isSound(format)) return item.audioBytes ?? (item.hasVideo ? null : item.bytes);
  if (item.qualities.length === 0) return item.bytes;
  const wanted = res ?? FIRST_RES;
  const pick = item.qualities.find((q) => q.res <= wanted) ?? item.qualities[item.qualities.length - 1];
  return pick.bytes;
}

/** The line at the foot of the window. */
export function sizeLine(items: Item[], bytes: number | null): string {
  const size = bytes === null ? null : `About ${sizeText(bytes)}`;
  if (items.length > 1) return `${items.length} on this page. ${size ?? "Size unknown"}`;
  return size ?? "Size unknown. Asks at 2 GB.";
}

/** MP4 and MOV come out as H.264. "Original" is what the site has, so it only says so where it does. */
export function qualityLabel(res: number | null, format: Format, qualities: Item["qualities"]): string {
  const at = res ?? FIRST_RES;
  const pick = qualities.find((q) => q.res <= at) ?? qualities[qualities.length - 1];
  return `Up to ${at}p${format !== "video" || pick?.h264 ? ", H.264" : ""}`;
}

export type Said = { title: string; body: string; command?: string };

export function missingTools(have: Pick<Have, "ytdlp" | "ffmpeg">): Said | null {
  if (have.ytdlp && have.ffmpeg) return null;
  const names = [...(have.ytdlp ? [] : ["yt-dlp"]), ...(have.ffmpeg ? [] : ["ffmpeg"])];
  return {
    title: `${names.join(" and ")} ${names.length > 1 ? "are" : "is"} not installed`,
    body: `Tastenote uses your own ${names.length > 1 ? "copies" : "copy"}. Run this in Terminal, then check again.`,
    command: `brew install ${names.join(" ")}`,
  };
}

/** A size the user must agree to. `free`: bytes free on this disk, when known. */
export function bigWords(p: Pick<Problem, "bytes" | "disk">, free: number | null): Said {
  const bytes = p.bytes ?? null;
  const room = free === null ? "" : ` ${sizeText(free)} is free on this disk.`;
  if (p.disk) return { title: "Less than 5 GB would be left", body: `${bytes === null ? "This download" : `About ${sizeText(bytes)} to download, which`} would leave less than 5 GB on this disk.${room}` };
  return { title: "This is over 2 GB", body: `${bytes === null ? "The size was not known, and it has passed 2 GB." : `About ${sizeText(bytes)} will be downloaded.`}${room}` };
}

const WORDS: Record<string, Said> = {
  nothing: { title: "Couldn't read this page", body: "If the site worked before, yt-dlp may be out of date. Media that needs a sign-in can't be saved.", command: "brew upgrade yt-dlp" },
  offline: { title: "Couldn't reach the site", body: "Check the connection, then try again." },
  timeout: { title: "Reading the page took too long", body: "It was given up after 30 seconds." },
  address: { title: "Tastenote can't save from this address", body: "Only web pages, never Tastenote itself. A page that leads there is refused too." },
  drm: { title: "This media is protected", body: "The site marks it as DRM protected. Tastenote does not save protected media." },
  live: { title: "Live streams can't be saved", body: "Save it once the stream is over and the page offers it as a video." },
  playlist: { title: "Playlists and channels can't be saved", body: "Open one video's own page and save from there." },
  unreadable: { title: "The file couldn't be read", body: "What the site sent is not a video or sound Tastenote can open. Nothing was saved.", command: "brew upgrade yt-dlp" },
  "no-sound": { title: "This media has no sound", body: "Save it as video instead." },
  "no-picture": { title: "This media has no picture", body: "Save it as sound instead." },
};

export function problemWords(p: Problem, free: number | null = null): Said {
  if (p.code === "tools") return missingTools({ ytdlp: false, ffmpeg: false })!;
  if (p.code === "big") return bigWords(p, free);
  return WORDS[p.code] ?? { title: "Couldn't save", body: p.what ?? "Something went wrong. Nothing was saved." };
}

/** One line in the list of downloads. */
export function problemLine(p: Problem): string {
  if (p.code === "nothing") return "Couldn't save. yt-dlp may be out of date.";
  return `${problemWords(p).title}.`;
}

/** "Downloading, 16 of 48 MB" and the like, and how much of the bar is filled (0..1, or none). */
export function progressWords(state: "waiting" | "downloading" | "converting" | "saving", done: number, total: number | null, part: number | null, to: Format): { line: string; filled: number | null } {
  if (state === "waiting") return { line: "Waiting", filled: null };
  if (state === "saving") return { line: "Saving", filled: 1 };
  if (state === "converting") {
    const name = to === "video" || to === "audio" ? "" : ` to ${to.toUpperCase()}`;
    return { line: `Converting${name}${part === null ? "" : `, ${Math.round(part * 100)}%`}`, filled: part };
  }
  if (done === 0) return { line: "Starting", filled: 0 };
  if (total === null || total < done) return { line: `Downloading, ${sizeText(done)}`, filled: null };
  return { line: `Downloading, ${sizeText(done)} of ${sizeText(total)}`, filled: done / total };
}
