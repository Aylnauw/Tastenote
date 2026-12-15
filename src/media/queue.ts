// The line of downloads: one runs at a time, the rest wait. It lives outside the board's view, so
// leaving or renaming the board does not stop it.

import { asProblem, type Delivered, type MediaHost, type Problem, type Request } from "./host";

export type Job = {
  key: string;
  /** The board to put the result on, by the name it has now. */
  board: string;
  /** The page card the result gets its arrow from. */
  origin: string;
  /** The page's address, kept as the result's source. */
  source: string;
  title: string;
  request: Request;
  state: "waiting" | "downloading" | "converting" | "saving" | "ask" | "failed";
  done: number;
  total: number | null;
  part: number | null;
  problem: Problem | null;
};

export type NewJob = Pick<Job, "board" | "origin" | "source" | "title" | "request">;

export type Queue = {
  jobs(): readonly Job[];
  subscribe(f: () => void): () => void;
  add(job: NewJob): void;
  /** Takes a job out of the line, stopping it if it runs. */
  cancel(key: string): void;
  /** A failed job again; `bigOk` when the user agreed to the size. */
  retry(key: string, bigOk?: boolean): void;
  renamed(from: string, to: string): void;
  /** Whether anything would be lost by quitting. */
  busy(): boolean;
  cancelAll(): void;
};

/**
 * `deliver` gets the fetched file onto its board (or elsewhere) and `arrived` shows it there.
 * `md` is the note that goes beside a file that cannot reach its board.
 */
export function createQueue(host: MediaHost, md: (job: Job) => string, arrived: (job: Job, got: Delivered) => Promise<void>): Queue {
  let jobs: readonly Job[] = [];
  const heard = new Set<() => void>();
  let running: string | null = null;
  let next = 0;

  const set = (to: readonly Job[]) => {
    jobs = to;
    heard.forEach((f) => f());
  };
  const change = (key: string, more: Partial<Job>) => set(jobs.map((j) => (j.key === key ? { ...j, ...more } : j)));
  const find = (key: string) => jobs.find((j) => j.key === key);
  const drop = (key: string) => set(jobs.filter((j) => j.key !== key));

  host.progress((p) => {
    const job = find(p.job);
    if (!job || job.key !== running || job.state === "waiting" || job.state === "failed" || job.state === "ask") return;
    change(p.job, { state: p.phase, done: p.done ?? job.done, total: p.total === undefined ? job.total : p.total, part: p.part ?? null });
  });

  const run = async (key: string) => {
    try {
      await host.fetch(key, find(key)!.request);
      const job = find(key);
      // Cancelled just as it finished: the file goes with the job.
      if (!job) return void (await host.cancel(key));
      change(key, { state: "saving" });
      // Read again: the board may have been renamed during the download.
      const now = find(key)!;
      const got = await host.deliver(key, now.board, now.title, md(now));
      const last = find(key) ?? now;
      drop(key);
      await arrived(last, got);
    } catch (e) {
      const problem = asProblem(e);
      if (problem.code === "cancelled") drop(key);
      else if (find(key)) change(key, { state: problem.code === "big" ? "ask" : "failed", problem });
      else console.error("could not save the media", problem);
    }
  };

  const pump = () => {
    if (running !== null) return;
    const job = jobs.find((j) => j.state === "waiting");
    if (!job) return;
    running = job.key;
    change(job.key, { state: "downloading", done: 0, total: job.request.expect, part: null, problem: null });
    void run(job.key).finally(() => {
      running = null;
      pump();
    });
  };

  const stop = (key: string) => void host.cancel(key).catch((e: unknown) => console.error("could not cancel", e));

  return {
    jobs: () => jobs,
    subscribe(f) {
      heard.add(f);
      return () => heard.delete(f);
    },
    add(job) {
      set([...jobs, { ...job, key: `media-${Date.now()}-${next++}`, state: "waiting", done: 0, total: null, part: null, problem: null }]);
      pump();
    },
    cancel(key) {
      if (!find(key)) return;
      drop(key);
      // Also drops a file that was fetched and could not be delivered.
      stop(key);
    },
    retry(key, bigOk) {
      const job = find(key);
      if (!job) return;
      change(key, { state: "waiting", problem: null, request: { ...job.request, bigOk: bigOk ?? job.request.bigOk } });
      pump();
    },
    renamed(from, to) {
      if (jobs.some((j) => j.board === from)) set(jobs.map((j) => (j.board === from ? { ...j, board: to } : j)));
    },
    busy: () => jobs.some((j) => j.state !== "failed"),
    cancelAll() {
      const all = jobs;
      set([]);
      all.forEach((j) => stop(j.key));
    },
  };
}
