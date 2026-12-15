import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|rs|swift|mjs)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
const calling = (dir: string, re: RegExp) => files(dir).filter((f) => re.test(readFileSync(f, "utf8")));

describe("only the user's press reaches the language download", () => {
  it("is started from one button in the app, and nowhere else", () => {
    expect(calling("src", /jobs\.download\(/)).toEqual(["src/speech/TranscriptPanel.tsx"]);
    const panel = readFileSync("src/speech/TranscriptPanel.tsx", "utf8");
    expect(panel.match(/jobs\.download\(/g)).toHaveLength(1);
    expect(panel).toMatch(/className="tx-btn go" onClick=\{\(\) => \{ speech\.jobs\.clear\(key\); speech\.jobs\.download\(language\); \}\}/);
  });
  it("runs the downloader only from the speech_download command", () => {
    expect(calling("src-tauri/src", /\.getter\b/)).toEqual(["src-tauri/src/speech.rs"]);
    const rust = readFileSync("src-tauri/src/speech.rs", "utf8");
    expect(rust.match(/&env\.getter/g)).toHaveLength(1);
    expect(rust.match(/download\(&env/g)).toHaveLength(1);
  });
  it("is named by no code of Claude's server or its helpers", () => {
    expect(calling("mcp/src", /speech-get|downloadAndInstall|speech_download/).filter((f) => !f.endsWith("transcripts.test.ts"))).toEqual([]);
    expect(calling("mcp/helper", /downloadAndInstall/)).toEqual([]);
    expect(calling("src-tauri/helper", /downloadAndInstall/)).toEqual(["src-tauri/helper/get-speech.swift"]);
  });
});
