import { describe, expect, it, vi } from "vitest";
import { createAutoCommit } from "./autoCommit";

describe("automatic commits", () => {
  it("commits 5 minutes after the last change", async () => {
    vi.useFakeTimers();
    const commit = vi.fn(async () => {});
    const auto = createAutoCommit(commit);
    auto.touched();
    await vi.advanceTimersByTimeAsync(299_000);
    auto.touched();
    await vi.advanceTimersByTimeAsync(299_000);
    expect(commit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(commit).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("commits at once when asked, disarms, never twice at the same time, and keeps quiet about a failure", async () => {
    vi.useFakeTimers();
    let running = 0;
    let most = 0;
    let calls = 0;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const auto = createAutoCommit(async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      if (++calls === 2) throw new Error("locked");
    });
    auto.touched();
    const all = Promise.all([auto.now(), auto.now()]);
    await vi.advanceTimersByTimeAsync(600_000);
    await all;
    expect([calls, most]).toEqual([2, 1]);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
    vi.useRealTimers();
  });
});
