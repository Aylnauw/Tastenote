import fs from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join } from "node:path";
import { accessOf, type PageFile } from "../../src/store/wiki.js";
import { withBoardLock } from "./lock.js";
import { mine, wrote } from "./wikiGit.js";

// The wiki on disk for the server (and the e2e server), with the rules of src-tauri/src/wiki.rs:
// only the listed places, no link followed, pages strictly UTF-8.

/** Where the references root keeps what belongs to the wiki. Never inside the wiki itself. */
export const OWN = ".wiki";

export class WikiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WikiError";
  }
}

const code = (e: unknown) => (e as { code?: string }).code;

/** The wiki the user opened in the app, as `<refs>/.wiki/root` says; null until then. */
export async function openedWiki(refs: string): Promise<string | null> {
  const text = await fs.readFile(join(refs, OWN, "root"), "utf8").catch(() => "");
  const path = text.replace(/\n$/, "");
  return isAbsolute(path) ? path : null;
}

/** The file of page `rel`. Refuses a hidden path and a link anywhere on the way. */
export async function pagePath(root: string, rel: string): Promise<string> {
  if (accessOf(rel) === "hidden") throw new WikiError(`not a page: ${rel}`);
  let at = root;
  for (const part of rel.split("/")) {
    at = join(at, part);
    const st = await fs.lstat(at).catch((e: unknown) => {
      if (code(e) === "ENOENT") return null;
      throw e;
    });
    if (st?.isSymbolicLink()) throw new WikiError(`not a page, a link: ${rel}`);
  }
  return at;
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export async function readPage(root: string, rel: string): Promise<string | null> {
  const path = await pagePath(root, rel);
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(path);
  } catch (e) {
    if (code(e) === "ENOENT") return null;
    throw e;
  }
  try {
    return utf8.decode(bytes);
  } catch {
    throw new WikiError(`not UTF-8 text: ${rel}`);
  }
}

export type Pages = { pages: (PageFile & { mtimeMs: number })[]; skipped: [string, string][] };

/** Every page that is shown, with its text. */
export async function listPages(root: string): Promise<Pages> {
  const out: Pages = { pages: [], skipped: [] };
  const take = async (path: string) => {
    try {
      const text = await readPage(root, path);
      if (text !== null) out.pages.push({ path, text, mtimeMs: (await fs.stat(join(root, path))).mtimeMs });
    } catch (e) {
      out.skipped.push([path, e instanceof Error ? e.message : String(e)]);
    }
  };
  const walk = async (rel: string) => {
    for (const d of await fs.readdir(join(root, rel), { withFileTypes: true })) {
      if (d.name.startsWith(".") || d.isSymbolicLink()) continue;
      const path = `${rel}/${d.name}`;
      if (d.isDirectory()) await walk(path);
      else if (accessOf(path) !== "hidden") await take(path);
    }
  };
  // The root first: a folder that cannot be read must not look like an empty wiki.
  await fs.readdir(root);
  for (const file of ["_index.md", "log.md"]) {
    if (await fs.lstat(join(root, file)).then((s) => s.isFile(), () => false)) await take(file);
  }
  for (const dir of ["wiki", "sources", "history"]) {
    if (await fs.lstat(join(root, dir)).then((s) => s.isDirectory(), () => false)) await walk(dir);
  }
  out.pages.sort((a, b) => (a.path < b.path ? -1 : 1));
  return out;
}

// ---------- writing ----------

/** Runs `f` under the wiki's one write lock, which the app takes too (`<refs>/.wiki`). */
export async function withWikiLock<T>(refs: string, f: () => Promise<T>): Promise<T> {
  const dir = join(refs, OWN);
  await fs.mkdir(dir, { recursive: true });
  return withBoardLock(dir, f);
}

export type Swapped = { ok: boolean; current: string | null };

/** `swapPage` for a caller that holds the lock already. */
export async function swapLocked(refs: string, root: string, rel: string, expected: string | null, next: string): Promise<Swapped> {
  if (accessOf(rel) !== "edit") throw new WikiError(`this page is read-only: ${rel}`);
  const own = join(refs, OWN);
  // What git knows of the page has to be looked at before it changes.
  const isMine = expected !== next && (await mine(own, root, rel, expected));
  const r = await swapNow(root, rel, expected, next);
  if (r.ok && expected !== next) await wrote(own, rel, isMine, next);
  return r;
}

async function swapNow(root: string, rel: string, expected: string | null, next: string): Promise<Swapped> {
  const path = await pagePath(root, rel);
  const before = await readPage(root, rel);
  if (before !== expected) return { ok: false, current: before };
  if (expected === next) return { ok: true, current: before };
  if (expected === null) await fs.mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.page-${process.pid}-${randomBytes(4).toString("hex")}.tmp`);
  try {
    // A copy first: permissions and Finder tags stay the page's.
    if (expected !== null) await fs.copyFile(path, tmp);
    await fs.writeFile(tmp, next, "utf8");
    if (expected === null) {
      // Fails when the page was made meanwhile.
      await fs.link(tmp, path);
      return { ok: true, current: next };
    }
    // Once more, right before it goes in: programs that take no lock write here too.
    const now = await readPage(root, rel);
    if (now !== expected) return { ok: false, current: now };
    await fs.rename(tmp, path);
    return { ok: true, current: next };
  } catch (e) {
    if (code(e) === "EEXIST") return { ok: false, current: await readPage(root, rel) };
    throw e;
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

/** Writes `next` only while the page reads `expected` (null: there is none yet). */
export const swapPage = (refs: string, root: string, rel: string, expected: string | null, next: string): Promise<Swapped> => withWikiLock(refs, () => swapLocked(refs, root, rel, expected, next));

/** Keeps a text that lost against the user's own, outside the wiki. */
export async function keepText(refs: string, rel: string, text: string): Promise<void> {
  if (accessOf(rel) !== "edit") throw new WikiError(`not a page: ${rel}`);
  const dir = join(refs, OWN, "conflicts");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, `${Date.now()}${randomBytes(3).toString("hex")}-${basename(rel)}`), text, { flag: "wx" });
}
