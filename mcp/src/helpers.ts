// Programs the server runs: its own compiled helpers, and the user's ffmpeg. Nothing outlives the
// server: what runs is ended and what was made is removed.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { speechWords } from "../../src/store/transcript.js";
import { RefsError } from "./refs.js";

/** A compiled helper: beside the bundled server, or in dist when run from the sources. */
export function helperPath(name: "tastenote-frame" | "tastenote-look" | "tastenote-speech"): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return [join(here, name), join(here, "../dist", name)].find((p) => existsSync(p)) ?? join(here, name);
}

/** A program the user installed with Homebrew; undefined when it is not there. */
export const findTool = (name: "ffmpeg" | "ffprobe") => ["/opt/homebrew/bin", "/usr/local/bin"].map((d) => join(d, name)).find((p) => existsSync(p));

const children = new Set<ChildProcess>();
/** Temporary folders in use, removed if the server ends before their owner does it. */
export const folders = new Set<string>();
let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  process.on("exit", () => {
    for (const c of children) c.kill("SIGKILL");
    for (const d of folders) rmSync(d, { recursive: true, force: true });
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(1));
}

/** Runs a program with its arguments as they are (no shell), giving each line it prints to `line`. */
export function run(program: string, args: string[], signal: AbortSignal | undefined, line: (l: string) => void): Promise<number> {
  watch();
  return new Promise((done, fail) => {
    if (signal?.aborted) return fail(new RefsError(speechWords("cancelled")));
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "ignore"] });
    children.add(child);
    const stop = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", stop, { once: true });
    let rest = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop()!;
      lines.forEach(line);
    });
    const end = () => {
      children.delete(child);
      signal?.removeEventListener("abort", stop);
    };
    child.on("error", (e) => {
      end();
      fail(e);
    });
    child.on("close", (code) => {
      end();
      if (signal?.aborted) return fail(new RefsError(speechWords("cancelled")));
      if (rest) line(rest);
      done(code ?? 1);
    });
  });
}
