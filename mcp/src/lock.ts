import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { basename, dirname, join } from "node:path";

// The board folder's write lock, shared with the app (src-tauri/src/lock.rs: same file, same rules).
//
// `.board.lock` is created with O_EXCL and holds "<pid> <token>". Whoever made it removes it. It is
// stale once its process has ended or after STALE_MS (a holder only reads, compares and writes one
// small file; one that takes longer touches the lock every BEAT_MS). A stale lock is removed under a second lock, `.board.lock.break`, so two waiters can
// never remove each other's fresh one.

export const LOCK_FILE = ".board.lock";
const STALE_MS = 10_000;
/** A holder that works longer keeps its lock fresh. */
const BEAT_MS = 2_000;
/** Longer than STALE_MS: a lock left behind never makes a whole save fail. */
const WAIT_MS = 12_000;

const code = (e: unknown) => (e as { code?: string }).code;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return code(e) === "EPERM";
  }
}

/** Creates `path` with `body`; false when it is already there. */
async function create(path: string, body: string): Promise<boolean> {
  try {
    await fs.writeFile(path, body, { flag: "wx" });
    return true;
  } catch (e) {
    if (code(e) === "EEXIST") return false;
    throw e;
  }
}

/** The lock's text when it is stale, else null. */
async function staleText(path: string): Promise<string | null> {
  try {
    const [text, st] = await Promise.all([fs.readFile(path, "utf8"), fs.lstat(path)]);
    if (Date.now() - st.mtimeMs > STALE_MS) return text;
    const pid = Number(text.split(" ")[0]);
    return Number.isInteger(pid) && pid > 0 && !alive(pid) ? text : null;
  } catch {
    return null;
  }
}

async function breakStale(path: string): Promise<void> {
  const seen = await staleText(path);
  if (seen === null) return;
  const guard = `${path}.break`;
  if (!(await create(guard, `${process.pid} break`))) {
    // Its maker died in the middle of this very step.
    if ((await staleText(guard)) !== null) await fs.rm(guard, { force: true });
    return;
  }
  try {
    if ((await staleText(path)) === seen) await fs.rm(path, { force: true });
  } finally {
    await fs.rm(guard, { force: true });
  }
}

/** Runs `f` while holding the lock of board folder `dir`. Rejects when the lock is not free within `waitMs`. */
export async function withBoardLock<T>(dir: string, f: () => Promise<T>, waitMs = WAIT_MS): Promise<T> {
  const path = join(dir, LOCK_FILE);
  const body = `${process.pid} ${randomBytes(6).toString("hex")}`;
  const until = Date.now() + waitMs;
  while (!(await create(path, body))) {
    if (Date.now() > until) throw new Error("the board is busy, try again");
    await breakStale(path);
    await sleep(2 + Math.random() * 8);
  }
  const mine = async () => (await fs.readFile(path, "utf8").catch(() => null)) === body;
  const beat = setInterval(() => void mine().then((ok) => (ok ? fs.utimes(path, new Date(), new Date()) : undefined)).catch(() => {}), BEAT_MS);
  beat.unref();
  try {
    return await f();
  } finally {
    clearInterval(beat);
    // Only our own: after a very long hold another writer may have taken it over.
    if (await mine()) await fs.rm(path, { force: true });
  }
}

/** Replaces `path` in one step, through a hidden temp file next to it. Never makes the folder. */
export async function writeAtomic(path: string, text: string): Promise<void> {
  const tmp = join(dirname(path), `.${basename(path)}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    await fs.writeFile(tmp, text, { encoding: "utf8", flag: "wx" });
    await fs.rename(tmp, path);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

export async function readOpt(path: string): Promise<string | null> {
  try {
    return await fs.readFile(path, "utf8");
  } catch (e) {
    if (code(e) === "ENOENT") return null;
    throw e;
  }
}

/** Writes `next` only while the file reads `expected` (null: no file). `current` is what it holds afterwards. */
export function swapText(path: string, expected: string | null, next: string): Promise<{ ok: boolean; current: string | null }> {
  return withBoardLock(dirname(path), async () => {
    const current = await readOpt(path);
    if (current !== expected) return { ok: false, current };
    if (current !== next) await writeAtomic(path, next);
    return { ok: true, current: next };
  });
}
