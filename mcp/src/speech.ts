import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Language, languageName, type Line, speechWords } from "../../src/store/transcript.js";
import { findTool, folders, helperPath, run } from "./helpers.js";
import { RefsError } from "./refs.js";

// Writing down what is said in a video or sound, with the speech helper the app also uses. The
// helper holds no way to download a language, and nothing here runs one that does.

/** What macOS's own reader cannot open: the user's ffmpeg makes sound of it first. */
const NEEDS_FFMPEG = /\.(webm|mkv|avi|ogg|opus)$/i;

/** The sound of `source` as a WAV in `dir`, on the file's own clock. */
async function converted(source: string, dir: string, signal?: AbortSignal): Promise<string> {
  const [ffmpeg, ffprobe] = [findTool("ffmpeg"), findTool("ffprobe")];
  if (!ffmpeg || !ffprobe) throw new RefsError(speechWords("tools"));
  let streams = "";
  const probed = await run(ffprobe, ["-v", "error", "-protocol_whitelist", "file", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", `file:${source}`], signal, (l) => (streams += l));
  if (probed !== 0) throw new RefsError(speechWords("unreadable"));
  if (!streams.trim()) throw new RefsError(speechWords("no-sound"));
  const out = join(dir, "sound.wav");
  const made = await run(ffmpeg, ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", `file:${source}`, "-map", "0:a:0", "-vn", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "16000", "-f", "wav", out], signal, () => {});
  if (made !== 0) throw new RefsError(speechWords("unreadable"));
  return out;
}

/** The words for a language that is not there: getting it is the user's to do, never this server's. */
const missingWords = (language: Language) =>
  `${speechWords("language", language)} Only the user can get it: ask them to press Download ${languageName(language)} in Tastenote.`;

/** The timed lines of what is said in `source`, which must already be validated. */
export async function transcribe(source: string, language: Language, signal?: AbortSignal): Promise<Line[]> {
  const dir = await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-speech-"));
  folders.add(dir);
  try {
    const sound = NEEDS_FFMPEG.test(source) ? await converted(source, dir, signal) : source;
    const lines: Line[] = [];
    let done = false;
    let error = "";
    const code = await run(helperPath("tastenote-speech"), [sound, language], signal, (l) => {
      let said: { s?: unknown; e?: unknown; text?: unknown; done?: unknown; error?: unknown };
      try {
        said = JSON.parse(l);
      } catch {
        return;
      }
      if (typeof said.s === "number" && typeof said.e === "number" && typeof said.text === "string") lines.push({ s: said.s, e: said.e, text: said.text });
      else if (said.done === true) done = true;
      else if (typeof said.error === "string") error = said.error;
    });
    if (error === "language") throw new RefsError(missingWords(language));
    if (error || !done || code !== 0) throw new RefsError(speechWords(error || "failed", language));
    return lines;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
    folders.delete(dir);
  }
}
