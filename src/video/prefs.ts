// How each video card plays this session (1.1.5): speed, loop, a range to loop in, sound. Kept in memory only.

import { useSyncExternalStore } from "react";

export const RATES = [0.25, 0.5, 1, 2] as const;
export type Rate = (typeof RATES)[number];

/** `range`: In and Out in seconds, In before Out. */
export type VideoPrefs = { rate: Rate; loop: boolean; range: [number, number] | null; sound: boolean };
export const DEFAULT_PREFS: VideoPrefs = { rate: 1, loop: false, range: null, sound: false };

/** The next speed up (1) or down (-1), staying at the ends. */
export function stepRate(rate: Rate, dir: 1 | -1): Rate {
  const i = RATES.indexOf(rate);
  return RATES[Math.min(RATES.length - 1, Math.max(0, (i < 0 ? 2 : i) + dir))];
}

/** "0.25×", "1×". */
export const rateText = (r: number) => `${r}×`;

/** Sets In or Out at `t`; one set past the other moves the other to make room. A range shorter than a frame is none. */
export function setRangeEnd(range: [number, number] | null, end: "in" | "out", t: number, duration: number, frame = 1 / 30): [number, number] | null {
  const len = duration > 0 ? duration : t;
  let [a, b] = range ?? [0, len];
  if (end === "in") {
    a = t;
    if (b <= a) b = len;
  } else {
    b = t;
    if (a >= b) a = 0;
  }
  return b - a >= frame ? [a, b] : null;
}

/**
 * Where playback goes after the frame at `t`: back to the start of the range or the video when it has
 * run past its end and loops; null to let it play on (or stop at the end without loop).
 */
export function wrapTo(t: number, duration: number, p: Pick<VideoPrefs, "loop" | "range">): number | null {
  if (p.range) {
    const [a, b] = p.range;
    if (t >= b - 0.001 || t < a - 0.25) return a;
    return null;
  }
  if (p.loop && duration > 0 && t >= duration - 0.001) return 0;
  return null;
}

const prefs = new Map<string, VideoPrefs>();
const listeners = new Set<() => void>();

export const videoPrefs = {
  get: (id: string): VideoPrefs => prefs.get(id) ?? DEFAULT_PREFS,
  set(id: string, patch: Partial<VideoPrefs>) {
    prefs.set(id, { ...videoPrefs.get(id), ...patch });
    for (const l of listeners) l();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

/** One card's settings, kept current. */
export function useVideoPrefs(id: string): VideoPrefs {
  return useSyncExternalStore(videoPrefs.subscribe, () => videoPrefs.get(id));
}

/** Puts the settings on a playing element: speed, keeping the pitch, and sound. */
export function applyPrefs(el: HTMLMediaElement, p: VideoPrefs) {
  if (el.playbackRate !== p.rate) el.playbackRate = p.rate;
  (el as HTMLMediaElement & { preservesPitch?: boolean }).preservesPitch = true;
  if (el.muted === p.sound) el.muted = !p.sound;
}
