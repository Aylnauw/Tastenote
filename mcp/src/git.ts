import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { CLAUDE_EMAIL, IGNORE, LOG_FORMAT, type Repo, type Staged, tracked, USER_EMAIL, type Who } from "../../src/store/history.js";
import { withBoardLock } from "./lock.js";
import { nfc } from "../../src/store/text.js";

// Git for the history, shut off from the user's settings (src-tauri/src/history.rs does the same):
// no hooks, no signing, no global or system config, and only the repo in the references root.

/** Never /usr/bin/git: without the developer tools it opens an install dialog. */
const PLACES = ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/Library/Developer/CommandLineTools/usr/bin/git", "/Applications/Xcode.app/Contents/Developer/usr/bin/git"];

export async function findGit(): Promise<string | null> {
  const set = process.env.TASTENOTE_GIT;
  for (const p of set ? [set] : PLACES) {
    if (await fs.access(p, constants.X_OK).then(() => true, () => false)) return p;
  }
  return null;
}

const CONFIG = [
  "core.hooksPath=/dev/null",
  "core.excludesFile=/dev/null",
  "core.attributesFile=/dev/null",
  "core.quotePath=false",
  "core.precomposeUnicode=true",
  "core.autocrlf=false",
  "core.fsmonitor=false",
  "commit.gpgSign=false",
];

/** The environment without anything that points git elsewhere. */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
}

function bytes(git: string, args: string[], env: NodeJS.ProcessEnv, input?: string): Promise<Buffer> {
  return new Promise((done, fail) => {
    const child = execFile(git, args, { env, encoding: "buffer", maxBuffer: 1 << 27 }, (e, out, err) => (e ? fail(new Error(`git: ${err.toString().trim() || e.message}`)) : done(out)));
    child.stdin!.on("error", () => {});
    child.stdin!.end(input ?? "");
  });
}
const run = async (git: string, args: string[], env: NodeJS.ProcessEnv, input?: string) => (await bytes(git, args, env, input)).toString("utf8");

/** `cat-file --batch` output: per object "<id> blob <size>\n<bytes>\n", in the order asked. */
function blobs(out: Buffer): string[] {
  const texts: string[] = [];
  for (let at = 0; at < out.length; ) {
    const end = out.indexOf(10, at);
    const size = Number(out.subarray(at, end).toString().split(" ")[2]);
    texts.push(out.subarray(end + 1, end + 1 + size).toString("utf8"));
    at = end + 2 + size;
  }
  return texts;
}

/** The Mac's git name, else the account's. Read with the user's config; reading runs nothing. */
async function userName(git: string): Promise<string> {
  const name = await run(git, ["config", "--global", "--get", "user.name"], cleanEnv()).catch(() => "");
  return name.trim() || userInfo().username;
}

/** Every commit has an index file of its own, so two that overlap cannot spoil each other's. */
const OWN_INDEX = "tastenote-index";
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export type GitIn = { bin: string; bytes(args: string[], input?: string, env?: NodeJS.ProcessEnv): Promise<Buffer>; text(args: string[], input?: string, env?: NodeJS.ProcessEnv): Promise<string> };
/** git on the repository in `root`, whoever it belongs to, shut off from its hooks and all settings. */
export function gitIn(bin: string, root: string): GitIn {
  const isolated = { ...cleanEnv(), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  const call: GitIn["bytes"] = (args, input, env = {}) =>
    bytes(bin, [`--git-dir=${join(root, ".git")}`, `--work-tree=${root}`, ...CONFIG.flatMap((c) => ["-c", c]), "--literal-pathspecs", ...args], { ...isolated, ...env }, input);
  return { bin, bytes: call, text: async (...a) => (await call(...a)).toString("utf8") };
}

/** The name and address the user's own commits carry. Read only. */
export async function userIdentity(git: string): Promise<[string, string]> {
  const email = await run(git, ["config", "--global", "--get", "user.email"], cleanEnv()).catch(() => "");
  return [await userName(git), email.trim() || USER_EMAIL];
}

function repo(git: string, root: string): Repo {
  const call = gitIn(git, root).bytes;
  const g = async (args: string[], input?: string, env?: NodeJS.ProcessEnv) => (await call(args, input, env)).toString("utf8");
  const list0 = async (args: string[]) => (await g(args)).split("\0").filter(Boolean);
  /** `args` with the paths handed over on stdin, however many they are. */
  const withPaths = (args: string[], paths: string[], env?: NodeJS.ProcessEnv) => g([...args, "--pathspec-from-file=-", "--pathspec-file-nul"], paths.join("\0"), env);

  /** A folder renamed in case only looks unchanged to git on a Mac, so its old entries are dropped first. */
  async function dropOldCase() {
    const here = await fs.readdir(root);
    const exact = new Set(here.map(nfc));
    const folded = new Set(here.map((n) => nfc(n).toLowerCase()));
    const indexed = new Set((await list0(["ls-files", "-z"])).flatMap((p) => (p.includes("/") ? [p.slice(0, p.indexOf("/"))] : [])));
    for (const dir of indexed) {
      if (!exact.has(nfc(dir)) && folded.has(nfc(dir).toLowerCase())) await g(["rm", "--cached", "-r", "-q", "--", dir]);
    }
  }

  /** A file that cannot be read stays out; it does not keep the others out. */
  async function add(paths: string[]): Promise<void> {
    try {
      await withPaths(["add", "-A", "-f"], paths);
    } catch (e) {
      const readable: string[] = [];
      for (const p of paths) {
        const bad = await fs.access(join(root, p), constants.R_OK).then(() => false, (x: { code?: string }) => x.code !== "ENOENT");
        if (!bad) readable.push(p);
      }
      if (readable.length === paths.length) throw e;
      console.error(`history: ${paths.length - readable.length} file(s) could not be read and stay out`);
      if (readable.length > 0) await withPaths(["add", "-A", "-f"], readable);
    }
  }

  return {
    async stage() {
      await dropOldCase();
      // Without the ignore rules: the rule is `tracked`, whatever .gitignore says by now.
      const paths = [...new Set(await list0(["ls-files", "-z", "--others", "--modified", "--deleted"]))].filter(tracked);
      if (paths.length > 0) await add(paths);
      const words = await list0(["diff", "--cached", "--name-status", "--no-ext-diff", "-M", "-z"]);
      const out: Staged[] = [];
      for (let i = 0; i < words.length; ) {
        const code = words[i++][0];
        if (code === "R") out.push({ status: "R", from: words[i++], path: words[i++] });
        else out.push({ status: code === "A" || code === "D" ? code : "M", path: words[i++] });
      }
      return out.filter((s) => tracked(s.path));
    },
    show: (rev, path) => g(["cat-file", "blob", `${rev}:${path}`]).catch(() => null),
    async files(rev, dir) {
      // "<mode> blob <id>\t<path>" per file.
      const list = (await list0(["ls-tree", "-z", rev, "--", `${dir}/`])).filter((l) => l.split(" ")[1] === "blob" && tracked(l.slice(l.indexOf("\t") + 1)));
      if (list.length === 0) return [];
      const texts = blobs(await call(["cat-file", "--batch"], list.map((l) => `${l.slice(0, l.indexOf("\t")).split(" ")[2]}\n`).join("")));
      return list.map((l, i) => [l.slice(l.lastIndexOf("/") + 1), texts[i]]);
    },
    async commit(paths, message, who) {
      // Through an index of its own: `git commit -- <paths>` reads the folder again, and on a Mac
      // that brings a case-renamed folder back under its old name.
      const index = join(root, ".git", `${OWN_INDEX}-${process.pid}-${randomBytes(3).toString("hex")}`);
      const own = { GIT_INDEX_FILE: index };
      const staged = new Map((await list0(["ls-files", "-s", "-z"])).map((line) => [nfc(line.slice(line.indexOf("\t") + 1)), line]));
      const head = (await g(["rev-parse", "-q", "--verify", "HEAD"]).catch(() => "")).trim();
      try {
        if (head) await g(["read-tree", head], undefined, own);
        const wanted = paths.filter(tracked);
        // What is gone first, so a new name never meets the old one.
        const gone = wanted.filter((p) => !staged.has(nfc(p))).map((p) => `0 ${"0".repeat(40)}\t${p}\0`);
        const there = wanted.flatMap((p) => (staged.has(nfc(p)) ? [`${staged.get(nfc(p))}\0`] : []));
        await g(["update-index", "-z", "--index-info"], [...gone, ...there].join(""), own);
        const tree = (await g(["write-tree"], undefined, own)).trim();
        const was = head ? (await g(["rev-parse", `${head}^{tree}`])).trim() : EMPTY_TREE;
        if (tree === was) return null;
        const [name, email] = who === "claude" ? ["Claude", CLAUDE_EMAIL] : [await userName(git), USER_EMAIL];
        const id = { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
        const made = (await g(["commit-tree", tree, ...(head ? ["-p", head] : []), "-F", "-"], message, id)).trim();
        await g(["update-ref", "HEAD", made, ...(head ? [head] : [])]);
        return made;
      } finally {
        await Promise.all([index, `${index}.lock`].map((p) => fs.rm(p, { force: true })));
      }
    },
    log: () => g(["log", `--format=${LOG_FORMAT}`]).catch(() => ""),
  };
}

/** The history of `root`, or null: no git, or no repo here that Tastenote was told to keep. */
export async function openRepo(root: string): Promise<Repo | null> {
  const git = await findGit();
  return git && (await isMarked(root)) ? repo(git, root) : null;
}

/** Whether the root holds a git repo that is not Tastenote's: the user's own, which is never touched. */
export const hasOtherRepo = async (root: string): Promise<boolean> => (await fs.lstat(join(root, ".git")).catch(() => null)) !== null && !(await isMarked(root));

async function isMarked(root: string): Promise<boolean> {
  const git = await findGit();
  // A real folder: a ".git" file or link could point anywhere.
  if (!git || !(await fs.lstat(join(root, ".git")).then((s) => s.isDirectory(), () => false))) return false;
  return (await run(git, ["config", "--file", join(root, ".git", "config"), "--get", "tastenote.history"], cleanEnv()).catch(() => "")).trim() === "true";
}

/** Turns history on: the repo, its mark and the ignore rules. Only the app does this for real boards. */
export async function initRepo(root: string): Promise<Repo> {
  const git = await findGit();
  if (!git) throw new Error("git was not found");
  const env = { ...cleanEnv(), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  if (await hasOtherRepo(root)) throw new Error("there is already a git repository here that is not Tastenote's");
  if (!(await isMarked(root))) await run(git, ["init", "-q", "--template=", "--initial-branch=main", root], env);
  await run(git, ["config", "--file", join(root, ".git", "config"), "tastenote.history", "true"], env);
  await fs.writeFile(join(root, ".gitignore"), IGNORE, { flag: "wx" }).catch((e: { code?: string }) => {
    if (e.code !== "EEXIST") throw e;
  });
  return repo(git, root);
}

/** git holds its own locks for milliseconds; one this old was left by a git that was killed. */
const LEFT_MS = 3_000;

/** Removes what a killed git left, so the next commit works. Waits for a lock that may be in use: the user's own git, say. */
async function clearLeftovers(root: string): Promise<void> {
  const git = join(root, ".git");
  // Ours are only made under the history's lock, which we hold.
  const own = (await fs.readdir(git).catch(() => [] as string[])).filter((f) => f.startsWith(OWN_INDEX));
  await Promise.all(own.map((f) => fs.rm(join(git, f), { force: true })));
  for (;;) {
    const heads = (await fs.readdir(join(git, "refs", "heads")).catch(() => [] as string[])).filter((f) => f.endsWith(".lock")).map((f) => join("refs", "heads", f));
    let held = false;
    for (const f of ["index.lock", "HEAD.lock", "packed-refs.lock", ...heads]) {
      const made = await fs.stat(join(git, f)).then((s) => s.mtimeMs, () => null);
      if (made === null) continue;
      if (Math.abs(Date.now() - made) > LEFT_MS) await fs.rm(join(git, f), { force: true });
      else held = true;
    }
    if (!held) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** One history writer at a time, the app included. Longer waits than a board's: writers queue here. */
export function withRepoLock<T>(root: string, f: () => Promise<T>, waitMs = 60_000): Promise<T> {
  return withBoardLock(
    join(root, ".git"),
    async () => {
      await clearLeftovers(root);
      return f();
    },
    waitMs,
  );
}
