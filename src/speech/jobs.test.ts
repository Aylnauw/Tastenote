import { describe, expect, it, vi } from "vitest";
import { parseTranscript } from "../store/transcript";
import type { SpeechHost } from "./host";
import { downloadKey, jobKey, speechJobs } from "./jobs";

function fake() {
  const calls: unknown[][] = [];
  const open = new Map<string, { resolve: (v: never) => void; reject: (e: unknown) => void }>();
  let tell: (job: string, at: number) => void = () => {};
  const wait = (job: string) => new Promise<never>((resolve, reject) => open.set(job, { resolve, reject }));
  const host: SpeechHost = {
    state: async () => "ready",
    run: (job, board, file, language) => (calls.push(["run", board, file, language]), wait(job)),
    save: async (board, file, text) => (calls.push(["save", board, file, text]), `${file}.md`),
    download: (job, language) => (calls.push(["download", language]), wait(job)),
    cancel: async (job) => void (calls.push(["cancel"]), open.get(job)?.reject("cancelled")),
    progress: (f) => ((tell = f), () => {}),
  };
  const last = () => [...open.keys()].slice(-1)[0];
  return { host, calls, tell: (at: number) => tell(last(), at), end: (v?: unknown) => open.get(last())!.resolve(v as never), fail: (e: unknown) => open.get(last())!.reject(e) };
}
const done = () => new Promise((r) => setTimeout(r, 0));

describe("speech jobs", () => {
  const key = jobKey("B", "a.mp4");
  it("shows progress from the press, then writes the transcript", async () => {
    const f = fake();
    const jobs = speechJobs(f.host, () => "2026-12-15");
    jobs.transcribe("B", "a.mp4", "en-US");
    expect(jobs.get().jobs.get(key)).toEqual({ language: "en-US", at: 0 });
    f.tell(0.42);
    expect(jobs.get().jobs.get(key)?.at).toBe(0.42);
    f.end([{ s: 1, e: 2, text: "Hello." }]);
    await done();
    expect(jobs.get().jobs.size).toBe(0);
    // The panel reads it by this name before the folder's watcher has told of it.
    expect(jobs.get().saved.get(key)).toBe("a.mp4.md");
    jobs.seen(key);
    expect(jobs.get().saved.size).toBe(0);
    const [, board, file, text] = f.calls.find((c) => c[0] === "save")! as string[];
    expect([board, file]).toEqual(["B", "a.mp4"]);
    expect(parseTranscript(text)).toEqual({ of: "a.mp4", language: "en-US", made: "2026-12-15", by: "user", lines: [{ s: 1, e: 2, text: "Hello." }] });
  });
  it("does not start the same file twice", () => {
    const f = fake();
    const jobs = speechJobs(f.host);
    jobs.transcribe("B", "a.mp4", "en-US");
    jobs.transcribe("B", "a.mp4", "ko-KR");
    expect(f.calls.filter((c) => c[0] === "run")).toHaveLength(1);
  });
  it("keeps why it failed, and says nothing of a cancel", async () => {
    const f = fake();
    const jobs = speechJobs(f.host);
    jobs.transcribe("B", "a.mp4", "en-US");
    f.fail("no-speech");
    await done();
    expect(jobs.get().failed.get(key)).toEqual({ code: "no-speech", language: "en-US" });
    jobs.transcribe("B", "a.mp4", "en-US");
    expect(jobs.get().failed.size).toBe(0);
    jobs.cancel(key);
    await done();
    expect([jobs.get().jobs.size, jobs.get().failed.size]).toEqual([0, 0]);
    expect(f.calls.some((c) => c[0] === "save")).toBe(false);
  });
  it("downloads a language only when asked, and tells listeners", async () => {
    const f = fake();
    const jobs = speechJobs(f.host);
    const heard = vi.fn();
    jobs.subscribe(heard);
    expect(f.calls).toEqual([]);
    jobs.download("ko-KR");
    expect(jobs.get().jobs.get(downloadKey("ko-KR"))).toEqual({ language: "ko-KR", at: 0 });
    f.end();
    await done();
    expect(jobs.get().jobs.size).toBe(0);
    expect(heard).toHaveBeenCalled();
  });
});
