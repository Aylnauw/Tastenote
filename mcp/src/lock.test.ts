import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LOCK_FILE, swapText, withBoardLock } from "./lock.js";

let dir: string;
const lock = () => join(dir, LOCK_FILE);
const gone = (p: string) => fs.stat(p).then(() => false, () => true);
/** A pid that existed and has ended. */
const deadPid = () => Number(execFileSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"]).toString());

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), "tastenote-lock-"));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe("withBoardLock", () => {
  it("two holders never overlap", async () => {
    let inside = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 20 }, () =>
        withBoardLock(dir, async () => {
          most = Math.max(most, ++inside);
          await new Promise((r) => setTimeout(r, 2));
          inside--;
        }),
      ),
    );
    expect(most).toBe(1);
    expect(await gone(lock())).toBe(true);
  });

  it("takes over a lock whose process has ended", async () => {
    await fs.writeFile(lock(), `${deadPid()} abc`);
    const t = performance.now();
    expect(await withBoardLock(dir, async () => "in")).toBe("in");
    expect(performance.now() - t).toBeLessThan(500);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it("takes over a lock older than 10 s, even of a live process", async () => {
    await fs.writeFile(lock(), `${process.pid} abc`);
    const old = new Date(Date.now() - 11_000);
    await fs.utimes(lock(), old, old);
    expect(await withBoardLock(dir, async () => "in")).toBe("in");
  });

  it("an empty lock file is respected while it is fresh, then taken over", async () => {
    await fs.writeFile(lock(), "");
    await expect(withBoardLock(dir, async () => "in", 100)).rejects.toThrow("busy");
    const old = new Date(Date.now() - 11_000);
    await fs.utimes(lock(), old, old);
    expect(await withBoardLock(dir, async () => "in")).toBe("in");
  });

  it("releases on throw", async () => {
    await expect(withBoardLock(dir, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await gone(lock())).toBe(true);
  });

  it("gives up after the wait and leaves the other's lock", async () => {
    await fs.writeFile(lock(), `${process.pid} other`);
    await expect(withBoardLock(dir, async () => "in", 100)).rejects.toThrow("busy");
    expect(await fs.readFile(lock(), "utf8")).toBe(`${process.pid} other`);
  });

  it("fails at once in a folder that is gone", async () => {
    await fs.rm(dir, { recursive: true });
    await expect(withBoardLock(dir, async () => "in")).rejects.toThrow();
    expect(await gone(dir)).toBe(true);
  });
});

describe("swapText", () => {
  const file = () => join(dir, "board.json");
  it("writes only on a match and says what is there otherwise", async () => {
    expect(await swapText(file(), "old", "x")).toEqual({ ok: false, current: null });
    expect(await swapText(file(), null, "a")).toEqual({ ok: true, current: "a" });
    expect(await swapText(file(), null, "b")).toEqual({ ok: false, current: "a" });
    expect(await swapText(file(), "a", "b")).toEqual({ ok: true, current: "b" });
    expect(await fs.readFile(file(), "utf8")).toBe("b");
    expect(await fs.readdir(dir)).toEqual(["board.json"]);
  });
});
