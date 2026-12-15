// Made-up speech for tests: three sentences said by macOS, with silence between, so where each starts
// is known. Needs ffmpeg; speech tests skip where it or the English language is missing.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HELPER = join(dirname(fileURLToPath(import.meta.url)), "../dist/tastenote-speech");
export const FFMPEG = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((p) => existsSync(p));

export const SENTENCES = ["The quick brown fox jumps over the lazy dog.", "We keep the grain and skip the camera shake.", "Every frame can become a card of its own."];
const GAP = 1.5;

/** Why speech tests cannot run here, or null. Asking the state downloads nothing. */
export function speechMissing(): string | null {
  if (!FFMPEG) return "ffmpeg is not installed";
  const state = (JSON.parse(execFileSync(HELPER, ["--state", "en-US"], { encoding: "utf8" })) as { state: string }).state;
  return state === "ready" ? null : `English speech is not on this Mac (${state})`;
}

export const ffmpeg = (dir: string, ...args: string[]) => execFileSync(FFMPEG!, ["-v", "error", "-y", ...args], { cwd: dir });
const seconds = (path: string) => Number(execFileSync(join(dirname(FFMPEG!), "ffprobe"), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], { encoding: "utf8" }));

/** Writes "speech.wav" in `dir` and returns the time each sentence starts at. */
export function speechWav(dir: string): number[] {
  const starts: number[] = [];
  let at = 0;
  SENTENCES.forEach((words, i) => {
    execFileSync("/usr/bin/say", ["-v", "Samantha", "-o", join(dir, `s${i}.aiff`), words]);
    ffmpeg(dir, "-i", `s${i}.aiff`, "-af", `apad=pad_dur=${GAP}`, "-ar", "22050", "-ac", "1", `s${i}.wav`);
    starts.push(at);
    at += seconds(join(dir, `s${i}.wav`));
  });
  writeFileSync(join(dir, "list.txt"), SENTENCES.map((_, i) => `file 's${i}.wav'\n`).join(""));
  ffmpeg(dir, "-f", "concat", "-i", "list.txt", "-c", "copy", "speech.wav");
  if (!readFileSync(join(dir, "speech.wav")).length) throw new Error("no speech made");
  return starts;
}

/** A video with that sound, in the container the name says. */
export function speechVideo(dir: string, name: string, delay = 0) {
  const codecs = name.endsWith(".webm") ? ["-c:v", "libvpx-vp9", "-c:a", "libopus"] : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"];
  ffmpeg(dir, "-f", "lavfi", "-i", `color=c=teal:s=320x240:r=30:d=${delay + 14}`, "-itsoffset", String(delay), "-i", "speech.wav", "-map", "0:v", "-map", "1:a", ...codecs, name);
}

export const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").trim();
