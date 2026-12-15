// What the app asks of speech recognition (src-tauri/src/speech.rs). In a browser there is none;
// the e2e server stands it in (tests/e2e/speechFake.js) by setting `window.__tastenoteSpeech`.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Language, Line } from "../store/transcript";

export type SpeechState = "ready" | "download" | "unsupported" | "old";

export interface SpeechHost {
  /** Whether a language is on this Mac. Asking downloads nothing. */
  state(language: Language): Promise<SpeechState>;
  /** Rejects with a code speechWords() knows. */
  run(job: string, board: string, file: string, language: Language): Promise<Line[]>;
  /** Writes a new transcript of `file`; returns its name. */
  save(board: string, file: string, text: string): Promise<string>;
  /** Apple's download of a language: only ever from the user's own press. */
  download(job: string, language: Language): Promise<void>;
  cancel(job: string): Promise<void>;
  /** How far the jobs are, 0 to 1. Returns the way to stop. */
  progress(f: (job: string, at: number) => void): () => void;
}

const tauriSpeech: SpeechHost = {
  state: (language) => invoke("speech_state", { locale: language }),
  run: (job, board, file, language) => invoke("speech_run", { job, board, file, locale: language }),
  save: (board, file, text) => invoke("speech_save", { board, file, text }),
  download: (job, language) => invoke("speech_download", { job, locale: language }),
  cancel: (job) => invoke("media_cancel", { job }),
  progress(f) {
    const stop = listen<{ job: string; at: number }>("speech-progress", (e) => f(e.payload.job, e.payload.at));
    return () => void stop.then((s) => s());
  },
};

export function speechHost(): SpeechHost | null {
  if (isTauri()) return tauriSpeech;
  return (window as { __tastenoteSpeech?: SpeechHost }).__tastenoteSpeech ?? null;
}
