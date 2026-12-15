import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { join } from "node:path";
import { CLAUDE_EMAIL, type Who } from "../../src/store/history.js";
import { findGit, gitIn, type GitIn, userIdentity } from "./git.js";
import { readOpt, writeAtomic } from "./lock.js";
import { nfc } from "../../src/store/text.js";

// The wiki's history, in the git repository the user already has there. src-tauri/src/wiki_git.rs
// does the same for the app and says why: only what Tastenote wrote is committed, `.wiki/pending.json`
// says what that is, and the repository's hooks, filters, settings, locks and staged work stay alone.

const PENDING = "pending.json";
const BUSY = ["index.lock", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply"];
/** `text`: what Tastenote left there, null when it took the page away. `from`: the name git knows a renamed page by. */
type Wrote = { text: string | null; from?: string };
type Pending = Record<string, Wrote>;
type Entry = { mode: string; blob: string } | null;

export async function pending(own: string): Promise<Pending> {
  try {
    const p: unknown = JSON.parse((await readOpt(join(own, PENDING))) ?? "{}");
    return typeof p === "object" && p !== null ? (p as Pending) : {};
  } catch {
    return {};
  }
}
const setPending = (own: string, p: Pending) => writeAtomic(join(own, PENDING), JSON.stringify(p));

async function open(root: string): Promise<GitIn | null> {
  // A real folder only: a ".git" file or link could point anywhere.
  if (!(await fs.lstat(join(root, ".git")).then((s) => s.isDirectory(), () => false))) return null;
  const bin = await findGit();
  return bin ? gitIn(bin, root) : null;
}

async function entries(git: GitIn, rel: string): Promise<{ index: Entry; head: Entry }> {
  const name = nfc(rel);
  const staged = (await git.text(["ls-files", "-s", "-z", "--", name])).split("\0").filter(Boolean).map((l) => l.split(/[\t ]/));
  if (staged.length > 1 || (staged[0] && staged[0][2] !== "0")) throw new Error("the page is in the middle of a merge");
  const tree = (await git.text(["ls-tree", "-z", "HEAD", "--", name])).split("\0").filter(Boolean).map((l) => l.split(/[\t ]/));
  return { index: staged[0] ? { mode: staged[0][0], blob: staged[0][1] } : null, head: tree[0] ? { mode: tree[0][0], blob: tree[0][2] } : null };
}
const same = (a: Entry, b: Entry) => a?.blob === b?.blob && a?.mode === b?.mode;

/** With the wiki's lock held, before a write over `now`: may the write be committed later? */
export async function mine(own: string, root: string, rel: string, now: string | null): Promise<boolean> {
  const p = await pending(own);
  if (rel in p) return p[rel].text === now;
  try {
    const git = await open(root);
    if (!git) return false;
    const { index, head } = await entries(git, rel);
    if (!same(index, head)) return false;
    if (head === null || now === null) return head === null && now === null;
    return (await git.bytes(["cat-file", "blob", head.blob])).equals(Buffer.from(now));
  } catch {
    return false;
  }
}

/** After the write: `text` is what the page holds now. */
export async function wrote(own: string, rel: string, isMine: boolean, text: string | null, from?: string): Promise<void> {
  try {
    const p = await pending(own);
    if (!isMine && !(rel in p)) return;
    // Renamed twice before a commit: git still has the first name.
    const first = from === undefined ? p[rel]?.from : (p[from]?.from ?? from);
    if (isMine) p[rel] = { text, ...(first !== undefined && text !== null ? { from: first } : {}) };
    else delete p[rel];
    await setPending(own, p);
  } catch (e) {
    console.error("history: not noted:", e);
  }
}

async function special(git: GitIn, rel: string, text: string, known: boolean): Promise<boolean> {
  const words = (await git.text(["check-attr", "-z", "filter", "text", "eol", "--", rel])).split("\0");
  const set = (name: string) => words.some((w, i) => i % 3 === 1 && w === name && !["unspecified", "unset"].includes(words[i + 1]));
  if (set("filter") || (text.includes("\r") && (set("text") || set("eol")))) return true;
  return !known && (await git.text(["check-ignore", "-q", "--", rel]).then(() => true, () => false));
}

/** Commits what Tastenote wrote and nothing else. With the wiki's lock held. Null: nothing to do, or git is busy. */
export async function commit(own: string, root: string, message: string, who: Who, read: (rel: string) => Promise<string | null>): Promise<string | null> {
  const p = await pending(own);
  const git = Object.keys(p).length > 0 ? await open(root) : null;
  if (!git) return null;
  for (const f of BUSY) if (await fs.lstat(join(root, ".git", f)).then(() => true, () => false)) return null;
  const head = (await git.text(["rev-parse", "-q", "--verify", "HEAD^{commit}"]).catch(() => "")).trim();
  if (!head) return null;
  const line = (e: Entry, name: string) => (e ? `${e.mode} ${e.blob}\t${name}\0` : `0 ${"0".repeat(40)}\t${name}\0`);
  const ours = new Map<string, { text: string | null; at: { index: Entry; head: Entry } }>();
  for (const [rel, { text }] of Object.entries(p)) {
    // Somebody else wrote over it, or staged or committed it meanwhile: not ours to commit any more.
    const now = (await isThere(root, rel)) ? await read(rel).catch(() => undefined) : null;
    const at = await entries(git, rel).catch(() => null);
    if (now !== text || !at || !same(at.index, at.head)) continue;
    if (text !== null && (await special(git, nfc(rel), text, at.head !== null))) continue;
    ours.set(rel, { text, at });
  }
  // A rename is both names or neither, or git would have the page twice or not at all.
  for (const [rel, { from }] of Object.entries(p)) {
    if (from === undefined || (ours.has(rel) && ours.has(from))) continue;
    ours.delete(rel);
    ours.delete(from);
  }
  let [next, old] = ["", ""];
  // What is gone first: on a Mac a new name in another case would meet the old one.
  for (const [rel, { text, at }] of [...ours].sort(([, a], [, b]) => Number(a.text !== null) - Number(b.text !== null))) {
    const name = nfc(rel);
    const blob = text === null ? null : (await git.text(["hash-object", "-w", "--no-filters", "--stdin"], text)).trim();
    if (blob === (at.head?.blob ?? null)) continue;
    next += line(blob === null ? null : { mode: at.head?.mode ?? "100644", blob }, name);
    old += line(at.index, name);
  }
  const made = next ? await writeCommit(own, git, head, next, old, message, who) : null;
  await setPending(own, {});
  return made;
}

/** Whether the folder holds a file spelled like this; a Mac's disk also answers to another case. */
async function isThere(root: string, rel: string): Promise<boolean> {
  const cut = rel.lastIndexOf("/");
  const names = await fs.readdir(join(root, rel.slice(0, Math.max(0, cut)))).catch(() => [] as string[]);
  return names.some((n) => nfc(n) === nfc(rel.slice(cut + 1)));
}

async function writeCommit(own: string, git: GitIn, head: string, next: string, old: string, message: string, who: Who): Promise<string> {
  const index = join(own, `index-${process.pid}-${randomBytes(4).toString("hex")}`);
  const env = { GIT_INDEX_FILE: index };
  let tree: string;
  try {
    await git.text(["read-tree", head], undefined, env);
    await git.text(["update-index", "-z", "--index-info"], next, env);
    tree = (await git.text(["write-tree"], undefined, env)).trim();
  } finally {
    await Promise.all([index, `${index}.lock`].map((f) => fs.rm(f, { force: true })));
  }
  const [name, email] = who === "claude" ? ["Claude", CLAUDE_EMAIL] : await userIdentity(git.bin);
  const id = { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
  const made = (await git.text(["commit-tree", tree, "-p", head, "-F", "-"], message, id)).trim();
  // The user's index first: git refuses while they use it, and then nothing has happened yet.
  await git.text(["update-index", "-z", "--index-info"], next);
  try {
    await git.text(["update-ref", "-m", "tastenote", "HEAD", made, head]);
  } catch (e) {
    await git.text(["update-index", "-z", "--index-info"], old);
    throw e;
  }
  return made;
}

/** A page's commits, newest first, through renames. For the e2e server; the app's is in Rust. */
export async function pageHistory(own: string, root: string, rel: string, now: string | null) {
  const git = await open(root);
  if (!git) return { on: false, left: false, versions: [] };
  const log = await git.text(["log", "-n", "200", "--follow", "-M", "--name-status", "-z", "--no-ext-diff", "--format=%x1e%H%x1f%aI%x1f%an%x1f%ae%x1f%s%x1f", "--", nfc(rel)]).catch(() => "");
  const versions = log.split("\x1e").slice(1).flatMap((r) => {
    const [id, at, who, email, text, files = ""] = r.split("\x1f");
    const words = files.split("\0").map((w) => w.replace(/^\n+/, "")).filter(Boolean);
    return words.length === 0 || words[0].startsWith("D") ? [] : [{ id, at, who, claude: email === CLAUDE_EMAIL, text, path: words[words.length - 1] }];
  });
  return { on: true, left: now !== null && !(await mine(own, root, rel, now)), versions };
}

export async function showVersion(root: string, id: string, rel: string): Promise<string> {
  const git = /^[0-9a-f]{40}$/.test(id) ? await open(root) : null;
  if (!git) throw new Error(`bad revision: ${id}`);
  return git.text(["cat-file", "blob", `${id}:${nfc(rel)}`]);
}
