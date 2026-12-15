import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasOtherRepo, initRepo, openRepo, withRepoLock } from "./git.js";

let root: string;
let home: string;
const env = { ...process.env };
const git = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "core.quotePath=false", ...a], { encoding: "utf8" });
const put = async (rel: string, text = rel) => {
  await fs.mkdir(join(root, rel, ".."), { recursive: true });
  await fs.writeFile(join(root, rel), text);
};
const files = () => git("ls-files", "-z").split("\0").filter(Boolean).map((f) => f.normalize("NFC")).sort();

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "tastenote-git-"));
  home = await fs.mkdtemp(join(tmpdir(), "tastenote-home-"));
  process.env.HOME = home;
});
afterEach(async () => {
  process.env = { ...env };
  await fs.rm(root, { recursive: true, force: true });
  await fs.rm(home, { recursive: true, force: true });
});

const commitAll = async (message = "m", who: "user" | "claude" = "user") => {
  const repo = (await openRepo(root))!;
  const staged = await repo.stage();
  return repo.commit(staged.flatMap((s) => (s.from ? [s.from, s.path] : [s.path])), message, who);
};

describe("the history repo", () => {
  it("commits only md, board.json and .gitignore, Korean names included", async () => {
    const B = "모션 레퍼런스";
    for (const f of ["board.json", "영상.mp4", "영상.mp4.md", "메모.md", ".thumbs/x.png", ".changes/a.json", ".seen.json", "board.json.20261213.bak", "pic.png"]) await put(`${B}/${f}`);
    await put(".new-1/board.json");
    await initRepo(root);
    await commitAll();
    expect(files()).toEqual([".gitignore", `${B}/board.json`, `${B}/메모.md`, `${B}/영상.mp4.md`]);
  });

  it("runs no hook and asks for no signature with both turned on", async () => {
    const mark = join(home, "ran");
    const hooks = join(home, "hooks");
    await fs.mkdir(hooks);
    for (const h of ["pre-commit", "commit-msg", "post-commit", "prepare-commit-msg"]) await fs.writeFile(join(hooks, h), `#!/bin/sh\ntouch "${mark}"\nexit 1\n`, { mode: 0o755 });
    await fs.writeFile(join(home, ".gitconfig"), `[core]\n\thooksPath = ${hooks}\n\texcludesFile = ${join(home, "ex")}\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = /nonexistent\n[user]\n\tname = 김하늘\n`);
    await fs.writeFile(join(home, "ex"), "*.md\n");
    await initRepo(root);
    await fs.cp(hooks, join(root, ".git", "hooks"), { recursive: true });
    await put("A/x.md");
    expect(await commitAll()).toMatch(/^[0-9a-f]{40}$/);
    await expect(fs.stat(mark)).rejects.toThrow();
    expect(git("log", "-1", "--format=%an|%ae|%cn").trim()).toBe("김하늘|you@tastenote.local|김하늘");
    expect(files()).toContain("A/x.md");
  });

  it("gives Claude's commits Claude's name", async () => {
    await initRepo(root);
    await put("A/x.md");
    await commitAll("c", "claude");
    expect(git("log", "-1", "--format=%an|%ae").trim()).toBe("Claude|claude@tastenote.local");
    expect(git("remote")).toBe("");
  });

  it("never commits into a repo above, or one it did not mark", async () => {
    execFileSync("git", ["init", "-q", root]);
    expect(await openRepo(root)).toBeNull();
    await fs.mkdir(join(root, "inner"));
    expect(await openRepo(join(root, "inner"))).toBeNull();
  });

  it("is off without git", async () => {
    await initRepo(root);
    process.env.TASTENOTE_GIT = "/nonexistent";
    expect(await openRepo(root)).toBeNull();
  });

  it("returns null when nothing differs, and reads a version back", async () => {
    await initRepo(root);
    await put("A/x.md", "one\n");
    const id = (await commitAll())!;
    expect(await commitAll()).toBeNull();
    await put("A/x.md", "two\n");
    const repo = (await openRepo(root))!;
    expect(await repo.show(id, "A/x.md")).toBe("one\n");
    expect(await repo.show(id, "A/none.md")).toBeNull();
    expect(await repo.files(id, "A")).toEqual([["x.md", "one\n"]]);
    expect(await repo.show("", "A/x.md")).toBe("one\n");
  });

  it("sees a folder renamed in case only, and commits only the paths asked for", async () => {
    await initRepo(root);
    await put("refs/board.json");
    await put("B/x.md");
    await commitAll();
    await fs.rename(join(root, "refs"), join(root, "Refs"));
    await put("B/x.md", "changed");
    const repo = (await openRepo(root))!;
    expect((await repo.stage()).find((s) => s.status === "R")).toEqual({ status: "R", from: "refs/board.json", path: "Refs/board.json" });
    await repo.commit(["refs/board.json", "Refs/board.json"], "renamed", "user");
    expect(git("show", "--name-status", "--format=", "-M", "HEAD").trim()).toBe("R100\trefs/board.json\tRefs/board.json");
    expect(git("show", "HEAD:B/x.md")).toBe("B/x.md");
    expect((await repo.stage()).map((s) => s.path)).toEqual(["B/x.md"]);
  });

  it("works right after a git was killed, whatever lock it left", async () => {
    await initRepo(root);
    await put("A/x.md");
    await commitAll();
    const left = ["index.lock", "HEAD.lock", "refs/heads/main.lock", "tastenote-index.lock", "tastenote-index-1-ab", "tastenote-index-1-ab.lock"];
    for (const [i, f] of left.entries()) {
      await fs.writeFile(join(root, ".git", f), "");
      await put("A/x.md", `after ${f}`);
      expect(await withRepoLock(root, () => commitAll()), f).toMatch(/^[0-9a-f]{40}$/);
      expect(git("rev-list", "--count", "HEAD").trim()).toBe(String(i + 2));
    }
    expect((await fs.readdir(join(root, ".git"), { recursive: true })).filter((f) => /\.lock$|tastenote-index/.test(f))).toEqual([]);
  }, 60_000);

  it("keeps its lock while it works longer than a lock left behind would last", async () => {
    await initRepo(root);
    let inside = 0;
    let most = 0;
    const slow = (ms: number) => withRepoLock(root, async () => {
      most = Math.max(most, ++inside);
      await new Promise((r) => setTimeout(r, ms));
      inside--;
    });
    const first = slow(12_500);
    await new Promise((r) => setTimeout(r, 50));
    await Promise.all([first, slow(10)]);
    expect(most).toBe(1);
  }, 30_000);

  it("two writers that overlap all the same never damage each other's commits", async () => {
    for (const b of ["A", "B", "C"]) await put(`${b}/board.json`, b);
    await initRepo(root);
    await commitAll();
    for (let i = 0; i < 12; i++) {
      await put("A/board.json", `a${i}`);
      await put("B/board.json", `b${i}`);
      const repo = (await openRepo(root))!;
      await repo.stage();
      await Promise.allSettled([repo.commit(["A/board.json"], "a", "user"), repo.commit(["B/board.json"], "b", "claude")]);
      expect(git("ls-tree", "-r", "--name-only", "HEAD").trim().split("\n").sort()).toEqual([".gitignore", "A/board.json", "B/board.json", "C/board.json"]);
    }
  }, 60_000);

  it("leaves a repo the user made alone, and says so", async () => {
    execFileSync("git", ["init", "-q", "-b", "work", root]);
    await expect(initRepo(root)).rejects.toThrow(/already/);
    expect(await openRepo(root)).toBeNull();
    expect(await hasOtherRepo(root)).toBe(true);
    await fs.rm(join(root, ".git"), { recursive: true });
    expect(await hasOtherRepo(root)).toBe(false);
    await initRepo(root);
    expect(await hasOtherRepo(root)).toBe(false);
    await initRepo(root);
  });

  it("one file it cannot read does not keep the others out", async () => {
    await initRepo(root);
    await put("A/x.md");
    await put("Z/locked.md");
    await fs.chmod(join(root, "Z/locked.md"), 0o000);
    expect(await commitAll()).toMatch(/^[0-9a-f]{40}$/);
    expect(files()).toEqual([".gitignore", "A/x.md"]);
  });

  it("recovers from a stale index.lock", async () => {
    await initRepo(root);
    await put("A/x.md");
    const lock = join(root, ".git", "index.lock");
    await fs.writeFile(lock, "");
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(lock, old, old);
    await withRepoLock(root, () => commitAll());
    expect(files()).toContain("A/x.md");
  });
});
