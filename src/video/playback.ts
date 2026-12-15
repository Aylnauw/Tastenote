import type { VideoInfo } from "./mp4";

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Frame shown at `time` seconds, clamped to 0..frames-1. */
export function frameOf(time: number, fps: number, frames: number): number {
  return clamp(Math.round(time * fps), 0, Math.max(0, frames - 1));
}

/** Seek time that lands inside `frame` (half a millisecond-ish past its start, so seeks never fall short). */
export function timeOf(frame: number, fps: number): number {
  return frame / fps + 0.001;
}

/** Frame under x (0..width) on the scrub bar; both ends clamp. */
export function scrubFrame(x: number, width: number, frames: number): number {
  if (!(width > 0)) return 0;
  return clamp(Math.floor((x / width) * frames), 0, Math.max(0, frames - 1));
}

/** "F 0012 / 372" */
export function badgeText(frame: number, frames: number): string {
  return `F ${String(frame).padStart(4, "0")} / ${frames}`;
}

/** "30", "29.97"; a variable frame rate adds " avg". */
export function fpsText(v: VideoInfo): string {
  const n = String(Number(v.fps.toFixed(2)));
  return v.variable ? `${n} avg` : n;
}

/** "0:12", or "1:05:03" from one hour. */
export function lengthText(seconds: number): string {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Whether two presentation times name the same frame (closer than half a frame at 120 fps). */
export function sameFrame(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.004;
}
