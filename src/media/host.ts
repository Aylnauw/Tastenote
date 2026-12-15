// What the app asks of media downloads (src-tauri/src/media). In a browser there are none; the e2e
// server stands them in (tests/e2e/mediaFake.js) by setting `window.__tastenoteMedia`.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type Format = "mp4" | "mov" | "video" | "mp3" | "m4a" | "wav" | "audio";

export type Item = {
  /** Its place among several media on the page, from 1. */
  index: number | null;
  title: string;
  duration: number | null;
  drm: boolean;
  live: boolean;
  ext: string | null;
  bytes: number | null;
  /** Best first. `res`: the picture's smaller side. */
  qualities: { res: number; bytes: number | null; h264: boolean }[];
  audioBytes: number | null;
  hasVideo: boolean;
};

/** Why it did not work (media/mod.rs); `code` is one of its names. */
export type Problem = { code: string; bytes?: number | null; disk?: boolean; what?: string };

export type Request = { url: string; index: number | null; format: Format; res: number | null; expect: number | null; bigOk: boolean };

export type Have = { ytdlp: boolean; ffmpeg: boolean; free: number | null };
export type Delivered = { to: "board" | "inbox" | "downloads"; file: string; bytes: number };
export type Progress = { job: string; phase: "downloading" | "converting" | "saving"; done?: number; total?: number | null; part?: number | null };

export interface MediaHost {
  tools(): Promise<Have>;
  /** Reads what the page holds. Contacts the site. */
  info(job: string, url: string): Promise<Item[]>;
  /** Downloads into a private folder; `deliver` puts it somewhere. */
  fetch(job: string, request: Request): Promise<{ ext: string; bytes: number }>;
  deliver(job: string, board: string, title: string, md: string): Promise<Delivered>;
  cancel(job: string): Promise<void>;
  /** How far the downloads are. Returns the way to stop. */
  progress(f: (p: Progress) => void): () => void;
}

export function asProblem(e: unknown): Problem {
  return typeof e === "object" && e !== null && "code" in e ? (e as Problem) : { code: "failed", what: String(e).replace(/^Error: /, "") };
}

const tauriMedia: MediaHost = {
  tools: () => invoke("media_tools"),
  info: (job, url) => invoke("media_info", { job, url }),
  fetch: (job, request) => invoke("media_fetch", { job, request }),
  deliver: (job, board, title, md) => invoke("media_deliver", { job, board, title, md }),
  cancel: (job) => invoke("media_cancel", { job }),
  progress(f) {
    const stop = listen<Progress>("media-progress", (e) => f(e.payload));
    return () => void stop.then((s) => s());
  },
};

export function mediaHost(): MediaHost | null {
  if (isTauri()) return tauriMedia;
  return (window as { __tastenoteMedia?: MediaHost }).__tastenoteMedia ?? null;
}
