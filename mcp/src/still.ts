// The frame of a video at one time, as a full-size PNG: the helper pins use, and the user's ffmpeg
// first for what macOS cannot open. The video is only read.

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { speechWords } from "../../src/store/transcript.js";
import { findTool, folders, helperPath, run } from "./helpers.js";
import { RefsError } from "./refs.js";

const NEEDS_FFMPEG = /\.(webm|mkv|avi)$/i;
/** How far before the time ffmpeg starts decoding: the frame on screen began within it. */
const BACK = 1.5;
const UNREADABLE = "The frame could not be read from this video.";

/** The last frame at or before `time`, written over until it is the right one. */
async function withFfmpeg(source: string, time: number, dir: string, signal?: AbortSignal): Promise<string> {
  const ffmpeg = findTool("ffmpeg");
  if (!ffmpeg) throw new RefsError(speechWords("tools"));
  const out = join(dir, "frame.bmp");
  for (const from of [Math.max(0, time - BACK), 0]) {
    const args = ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-ss", from.toFixed(4), "-i", `file:${source}`];
    args.push("-t", (time - from + 0.2).toFixed(4), "-vf", `select=lte(t\\,${(time - from + 0.001).toFixed(4)})`);
    args.push("-map", "0:v:0", "-an", "-fps_mode", "passthrough", "-c:v", "bmp", "-f", "image2", "-update", "1", out);
    if ((await run(ffmpeg, args, signal, () => {})) !== 0) throw new RefsError(UNREADABLE);
    if (existsSync(out)) return out;
  }
  throw new RefsError(UNREADABLE);
}

/** Writes the frame of `source` (already validated) at `time` to `out`. */
export async function grabFrame(source: string, time: number, out: string, signal?: AbortSignal): Promise<void> {
  const dir = await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-frame-"));
  folders.add(dir);
  try {
    let args: string[];
    if (NEEDS_FFMPEG.test(source)) {
      // ffmpeg ends at the last frame whatever is asked, so the length is checked first.
      const ffprobe = findTool("ffprobe");
      let length = "";
      if (ffprobe) await run(ffprobe, ["-v", "error", "-protocol_whitelist", "file", "-show_entries", "format=duration", "-of", "csv=p=0", `file:${source}`], signal, (l) => (length += l));
      if (Number(length) > 0 && time > Number(length) + 0.001) throw new RefsError("There is no frame at that time.");
      args = [await withFfmpeg(source, time, dir, signal), out, "--full"];
    } else args = [source, out, "--time", String(time), "--full"];
    const code = await run(helperPath("tastenote-frame"), args, signal, () => {});
    if (code !== 0) throw new RefsError(code === 3 ? "There is no frame at that time." : UNREADABLE);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
    folders.delete(dir);
  }
}
