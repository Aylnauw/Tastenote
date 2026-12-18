import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdNotice, NOTICE_MS, runNoticeTimer } from "./noticeTimer";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  holdNotice(false);
  vi.useRealTimers();
});

it("takes a notice away after six seconds", () => {
  const done = vi.fn();
  runNoticeTimer(NOTICE_MS, done);
  vi.advanceTimersByTime(5990);
  expect(done).not.toHaveBeenCalled();
  vi.advanceTimersByTime(20);
  expect(done).toHaveBeenCalledTimes(1);
});
it("waits for as long as it is held, then goes on from where it was", () => {
  const done = vi.fn();
  runNoticeTimer(NOTICE_MS, done);
  vi.advanceTimersByTime(4000);
  holdNotice(true);
  vi.advanceTimersByTime(60_000);
  expect(done).not.toHaveBeenCalled();
  holdNotice(false);
  vi.advanceTimersByTime(1900);
  expect(done).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(done).toHaveBeenCalledTimes(1);
});
it("does not vanish the moment it is let go", () => {
  const done = vi.fn();
  runNoticeTimer(NOTICE_MS, done);
  vi.advanceTimersByTime(5900);
  holdNotice(true);
  holdNotice(false);
  vi.advanceTimersByTime(1000);
  expect(done).not.toHaveBeenCalled();
});
it("says nothing once stopped", () => {
  const done = vi.fn();
  runNoticeTimer(NOTICE_MS, done)();
  vi.advanceTimersByTime(10_000);
  expect(done).not.toHaveBeenCalled();
});
