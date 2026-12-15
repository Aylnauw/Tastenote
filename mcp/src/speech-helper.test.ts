import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ffmpeg, HELPER, SENTENCES, speechMissing, speechVideo, speechWav, words } from "./speech-clips.js";

const missing = speechMissing();
if (missing) console.warn(`speech helper tests skipped: ${missing}`);

type Said = { progress?: number; s?: number; e?: number; text?: string; done?: true; error?: string; state?: string };
function helper(...args: string[]): { said: Said[]; code: number | null } {
  const r = spawnSync(HELPER, args, { encoding: "utf8", timeout: 60_000 });
  return { said: r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Said), code: r.status };
}
const linesOf = (said: Said[]) => said.filter((x) => x.text !== undefined) as Required<Pick<Said, "s" | "e" | "text">>[];
const state = (id: string) => helper("--state", id).said[0].state;

it("the helper holds no way to download a language", () => {
  const source = readFileSync(fileURLToPath(new URL("../helper/speech.swift", import.meta.url)), "utf8");
  expect(source).not.toMatch(/downloadAndInstall|assetInstallationRequest/);
});

describe.skipIf(missing !== null)("tastenote-speech", () => {
  let dir: string;
  let starts: number[];
  const at = (name: string) => join(dir, name);
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "tastenote-speech-test-"));
    starts = speechWav(dir);
    ffmpeg(dir, "-i", "speech.wav", "speech.m4a");
    ffmpeg(dir, "-i", "speech.wav", "speech.mp3");
    speechVideo(dir, "speech.mp4");
    speechVideo(dir, "speech.mov");
    speechVideo(dir, "late.mp4", 3);
    ffmpeg(dir, "-f", "lavfi", "-i", "color=s=320x240:d=2", "-c:v", "libx264", "silent.mp4");
    ffmpeg(dir, "-f", "lavfi", "-i", "anoisesrc=d=5:a=0.05", "noise.wav");
    writeFileSync(at("junk.mp4"), Buffer.alloc(5000, 7));
  }, 120_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each(["speech.wav", "speech.m4a", "speech.mp3", "speech.mp4", "speech.mov"])("gives the words and their times from %s", (name) => {
    const { said, code } = helper(at(name), "en-US");
    expect(code).toBe(0);
    expect(said[0]).toEqual({ progress: 0 });
    expect(said.at(-1)).toEqual({ done: true });
    const lines = linesOf(said);
    expect(lines.map((l) => words(l.text))).toEqual(SENTENCES.map(words));
    lines.forEach((l, i) => {
      expect(Math.abs(l.s - starts[i])).toBeLessThanOrEqual(0.5);
      expect(l.e).toBeGreaterThan(l.s);
    });
  });

  it("follows the player's clock when the sound starts late", () => {
    const lines = linesOf(helper(at("late.mp4"), "en-US").said);
    expect(lines.map((l) => words(l.text))).toEqual(SENTENCES.map(words));
    lines.forEach((l, i) => expect(Math.abs(l.s - (starts[i] + 3))).toBeLessThanOrEqual(0.5));
  });

  // The recognizer's own confidence tells guessing from hearing: made-up clips measured 0.84 to 0.99 for speech in the
  // right language, 0.54 to 0.81 for speech asked for in the other language, 0.35 for music (see LEAST_SURE).
  it.skipIf(state("ko-KR") !== "ready")("a song in the wrong language (English under music, asked for as Korean) says no speech, not nonsense lines", () => {
    ffmpeg(dir, "-f", "lavfi", "-i", "aevalsrc=0.25*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*2*t))+0.2*sin(2*PI*277*t)+0.2*sin(2*PI*330*t)+0.1*sin(2*PI*440*t*(1+0.02*sin(2*PI*5*t))):d=14:s=22050", "-i", "speech.wav", "-filter_complex", "[1:a]volume=0.5[v];[0:a][v]amix=inputs=2:duration=first:normalize=0", "-ac", "1", "wrong.wav");
    const { said, code } = helper(at("wrong.wav"), "ko-KR");
    expect(linesOf(said)).toEqual([]);
    expect([code, said.at(-1)]).toEqual([1, { error: "no-speech" }]);
  });

  it("music with no words says no speech", () => {
    ffmpeg(dir, "-f", "lavfi", "-i", "aevalsrc=0.25*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*2*t))+0.2*sin(2*PI*277*t)+0.2*sin(2*PI*330*t):d=12:s=22050", "-ac", "1", "music.wav");
    const { said, code } = helper(at("music.wav"), "en-US");
    expect(linesOf(said)).toEqual([]);
    expect([code, said.at(-1)]).toEqual([1, { error: "no-speech" }]);
  });

  it("speech under music still passes", () => {
    ffmpeg(dir, "-f", "lavfi", "-i", "aevalsrc=0.25*sin(2*PI*220*t)+0.2*sin(2*PI*277*t)+0.2*sin(2*PI*330*t):d=8:s=22050", "-i", "speech.wav", "-filter_complex", "[1:a]volume=0.5[v];[0:a][v]amix=inputs=2:duration=first:normalize=0", "-ac", "1", "mixed.wav");
    expect(linesOf(helper(at("mixed.wav"), "en-US").said).map((l) => words(l.text)).join(" ")).toContain("quick brown fox");
  });

  it("takes an awkward name as one value", () => {
    const name = `-x "quoted" $(echo no); 'q' 한.wav`;
    ffmpeg(dir, "-i", "speech.wav", at(name));
    expect(linesOf(helper(at(name), "en-US").said)).toHaveLength(3);
  });

  it.each([
    ["silent.mp4", "no-sound"],
    ["noise.wav", "no-speech"],
    ["junk.mp4", "unreadable"],
    ["nothing.mp4", "missing"],
  ])("says what is wrong with %s", (name, error) => {
    const { said, code } = helper(at(name), "en-US");
    expect(said.at(-1)).toEqual({ error });
    expect(code).toBe(1);
  });

  // Where Korean is not on this Mac, asking for it must say so and change nothing.
  it("downloads nothing for a language that is missing", () => {
    const before = state("ko-KR");
    if (before !== "download") return;
    expect(helper(at("speech.wav"), "ko-KR").said.at(-1)).toEqual({ error: "language" });
    expect(state("ko-KR")).toBe("download");
    expect(state("en-US")).toBe("ready");
  });
});
