// The transcripts being made and the language being downloaded. Kept outside the board, so they go
// on while the panel is closed or another board is open.

import { today } from "../ingest/rules";
import { type Language, stringifyTranscript } from "../store/transcript";
import { type SpeechHost, speechHost } from "./host";

export type Job = { language: Language; at: number };
export type Failed = { code: string; language: Language };
/** `saved`: a transcript just written, until the folder's listing has it. */
export type SpeechJobsState = { jobs: ReadonlyMap<string, Job>; failed: ReadonlyMap<string, Failed>; saved: ReadonlyMap<string, string> };

export const jobKey = (board: string, file: string) => `${board}/${file}`;
export const downloadKey = (language: Language) => `download:${language}`;

const codeOf = (e: unknown) => String(e).replace(/^Error: /, "");

export function speechJobs(host: SpeechHost, now: () => string = () => today()) {
  let state: SpeechJobsState = { jobs: new Map(), failed: new Map(), saved: new Map() };
  const listeners = new Set<() => void>();
  /** Per key, the id the running job goes by. */
  const ids = new Map<string, string>();
  let made = 0;

  const tell = () => {
    for (const f of listeners) f();
  };
  const setSaved = (key: string, name: string | null) => {
    const saved = new Map(state.saved);
    if (name === null) saved.delete(key);
    else saved.set(key, name);
    state = { ...state, saved };
  };
  const set = (key: string, job: Job | null, failed: Failed | null) => {
    const jobs = new Map(state.jobs);
    const fails = new Map(state.failed);
    if (job) jobs.set(key, job);
    else jobs.delete(key);
    if (failed) fails.set(key, failed);
    else fails.delete(key);
    state = { ...state, jobs, failed: fails };
    tell();
  };

  host.progress((id, at) => {
    for (const [key, mine] of ids) {
      const job = state.jobs.get(key);
      if (mine === id && job) set(key, { ...job, at }, null);
    }
  });

  function start(key: string, language: Language, work: (id: string) => Promise<void>) {
    if (state.jobs.has(key)) return;
    const id = `speech-${++made}-${Math.random().toString(36).slice(2, 8)}`;
    ids.set(key, id);
    set(key, { language, at: 0 }, null);
    work(id).then(
      () => set(key, null, null),
      (e: unknown) => {
        const code = codeOf(e);
        // The panel says why; only what has no words of its own is worth a log line.
        if (code !== "cancelled") console.warn("speech:", code);
        set(key, null, code === "cancelled" ? null : { code, language });
      },
    );
  }

  return {
    get: () => state,
    subscribe(f: () => void) {
      listeners.add(f);
      return () => void listeners.delete(f);
    },
    transcribe(board: string, file: string, language: Language) {
      start(jobKey(board, file), language, async (id) => {
        const lines = await host.run(id, board, file, language);
        const name = await host.save(board, file, stringifyTranscript({ of: file, language, made: now(), by: "user", lines }));
        setSaved(jobKey(board, file), name);
      });
    },
    /** Only ever from the user's own press. */
    download(language: Language) {
      start(downloadKey(language), language, (id) => host.download(id, language));
    },
    cancel(key: string) {
      const id = ids.get(key);
      if (id && state.jobs.has(key)) void host.cancel(id).catch((e: unknown) => console.error("could not cancel", e));
    },
    /** The folder's listing has the transcript now. */
    seen(key: string) {
      if (!state.saved.has(key)) return;
      setSaved(key, null);
      tell();
    },
    /** Forgets why the last try failed. */
    clear(key: string) {
      if (state.failed.has(key)) set(key, state.jobs.get(key) ?? null, null);
    },
  };
}
export type SpeechJobs = ReturnType<typeof speechJobs>;

let one: SpeechJobs | null = null;
/** The app's jobs; null without speech (a plain browser). */
export function appSpeech(): { host: SpeechHost; jobs: SpeechJobs } | null {
  const host = speechHost();
  if (!host) return null;
  one ??= speechJobs(host);
  return { host, jobs: one };
}
