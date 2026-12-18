import { createContext, useCallback, useMemo, useRef, useState } from "react";
import { JUMP_SECONDS } from "../audio/jump";
import type { VideoInfo } from "./mp4";
import { frameOf, scrubFrame, timeOf } from "./playback";
import { videoPrefs, wrapTo } from "./prefs";

export type Playback = {
  /** The one card playing now. */
  playingId: string | null;
  /** Cards played, stepped or scrubbed this session: they keep their video (and its frozen frame) after deselecting. */
  touched: Set<string>;
  /** Play or pause; playing one card pauses any other first. */
  toggle(id: string): void;
  /** Pause whatever plays, keeping the frame on screen. */
  stop(): void;
  /** One frame back or forward (pauses first). */
  step(id: string, dir: 1 | -1): void;
  /** Seek to `ratio` (0..1) of the length: by frame when the frame count is known, else by time. */
  scrub(id: string, ratio: number): void;
  register(id: string, el: HTMLMediaElement | null): void;
  /** Whether the card's video shows a frame of its own (or cannot play at all, and the poster is all there is). */
  frameReady(id: string): boolean;
  /** Pauses on the frame on screen and gives its presentation time; null without a video. */
  frameTime(id: string): number | null;
  /** Shows the frame at presentation time `t`, now or as soon as the card's video is there. */
  seekTime(id: string, t: number): void;
  /** Goes to `t`: a card that is playing plays on from there, another shows that place. */
  jump(id: string, t: number): void;
  /** Where the card is, once it has been played or sought; else null. */
  time(id: string): number | null;
};

const noop = () => {};
export const PlaybackContext = createContext<Playback>({
  playingId: null,
  touched: new Set(),
  toggle: noop,
  stop: noop,
  step: noop,
  scrub: noop,
  register: noop,
  frameReady: () => true,
  frameTime: () => null,
  seekTime: noop,
  jump: noop,
  time: () => null,
});

/** mediaTime of the frame each video last put on screen (requestVideoFrameCallback). */
export const shownTime = new WeakMap<HTMLMediaElement, number>();

/** A seek asked for while the video is still seeking waits for `seeked`; only the latest one runs. */
const queued = new WeakMap<HTMLMediaElement, number>();
function seekTo(el: HTMLMediaElement, t: number) {
  if (el.seeking) queued.set(el, t);
  else el.currentTime = t;
}

/** How far the picture can be from the last reported frame and still be that report running late, in seconds. */
const LATE = 0.25;

/**
 * A fast video's picture can run a frame or two on before its frame is reported, so a pause would leave
 * picture and number apart. This goes back to the reported frame. Not at the end (Play starts over from
 * there), nor while a jump is on its way.
 */
function settle(el: HTMLMediaElement) {
  const t = shownTime.get(el);
  if (t === undefined || el.ended || el.seeking || Math.abs(el.currentTime - t) > LATE) return;
  // Just past the frame's start, so the seek never lands on the one before.
  el.currentTime = t + 0.001;
}

/** The Board's playback state; `info` gives a card's frame count and fps when known. */
export function usePlayback(info: (id: string) => VideoInfo | undefined): Playback {
  const els = useRef(new Map<string, HTMLMediaElement>());
  // The frame a paused card is on (or seeking to). Steps count from here, so quick key presses
  // never read a frame the video has not shown yet.
  const at = useRef(new Map<string, number>());
  // A time asked for before the card's video was on screen.
  const wanted = useRef(new Map<string, number>());
  const [playingId, setPlayingId] = useState<string | null>(null);
  const playing = useRef<string | null>(null);
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const infoRef = useRef(info);
  infoRef.current = info;

  const touch = useCallback((id: string) => {
    setTouched((s) => (s.has(id) ? s : new Set(s).add(id)));
  }, []);
  const setPlaying = useCallback((id: string | null) => {
    playing.current = id;
    setPlayingId(id);
  }, []);

  const frameNow = (id: string, el: HTMLMediaElement): number | null => {
    const v = infoRef.current(id);
    if (!v) return null;
    return at.current.get(id) ?? frameOf(shownTime.get(el) ?? el.currentTime, v.fps, v.frames);
  };

  const pause = useCallback((id: string) => {
    const el = els.current.get(id);
    if (!el) return;
    el.pause();
    const v = infoRef.current(id);
    if (v) at.current.set(id, frameOf(shownTime.get(el) ?? el.currentTime, v.fps, v.frames));
    settle(el);
    if (playing.current === id) setPlaying(null);
  }, [setPlaying]);

  const stop = useCallback(() => {
    if (playing.current) pause(playing.current);
  }, [pause]);

  const toggle = useCallback((id: string) => {
    if (playing.current === id) {
      pause(id);
      return;
    }
    stop();
    const el = els.current.get(id);
    if (!el) return;
    queued.delete(el);
    at.current.delete(id);
    if (el.ended || (el.duration > 0 && el.currentTime >= el.duration)) el.currentTime = 0;
    touch(id);
    setPlaying(id);
    void el.play().catch(() => {
      if (playing.current === id) setPlaying(null);
    });
  }, [pause, stop, touch, setPlaying]);

  const step = useCallback((id: string, dir: 1 | -1) => {
    const el = els.current.get(id);
    const v = infoRef.current(id);
    // Sound has no frames: , and . jump instead.
    if (el instanceof HTMLAudioElement) {
      if (el.duration > 0) el.currentTime = Math.min(el.duration, Math.max(0, el.currentTime + dir * JUMP_SECONDS));
      return;
    }
    if (!el || !v) return;
    if (playing.current === id) pause(id);
    const from = frameNow(id, el) ?? 0;
    const to = Math.min(v.frames - 1, Math.max(0, from + dir));
    at.current.set(id, to);
    touch(id);
    seekTo(el, timeOf(to, v.fps));
  }, [pause, touch]);

  const scrub = useCallback((id: string, ratio: number) => {
    const el = els.current.get(id);
    if (!el) return;
    if (playing.current === id) pause(id);
    touch(id);
    const r = Math.min(1, Math.max(0, ratio));
    const v = infoRef.current(id);
    if (v) {
      const to = scrubFrame(r, 1, v.frames);
      at.current.set(id, to);
      seekTo(el, timeOf(to, v.fps));
    } else if (el.duration > 0) {
      seekTo(el, r * el.duration);
    }
  }, [pause, touch]);

  const show = useCallback((id: string, el: HTMLMediaElement, t: number) => {
    const v = infoRef.current(id);
    if (v) at.current.set(id, frameOf(t, v.fps, v.frames));
    // Just past the frame's start, so the seek never lands on the one before.
    seekTo(el, t + 0.001);
  }, []);

  const frameReady = useCallback((id: string): boolean => {
    const el = els.current.get(id);
    if (!el) return false;
    // Played or sought, and the frame there: before that the poster is what shows.
    return !!el.error || shownTime.has(el) || (el.readyState >= 2 && el.currentTime > 0 && !el.seeking);
  }, []);

  const frameTime = useCallback((id: string): number | null => {
    const el = els.current.get(id);
    if (!el || el.error) return null;
    if (playing.current === id) pause(id);
    const t = shownTime.get(el) ?? el.currentTime;
    touch(id);
    // The frame stays the one stepped to: only the screen is settled on `t`.
    seekTo(el, t + 0.001);
    return t;
  }, [pause, touch]);

  const seekTime = useCallback((id: string, t: number) => {
    touch(id);
    const el = els.current.get(id);
    if (!el) {
      wanted.current.set(id, t);
      return;
    }
    if (playing.current === id) pause(id);
    show(id, el, t);
  }, [pause, touch, show]);

  const jump = useCallback((id: string, t: number) => {
    const el = els.current.get(id);
    if (el && playing.current === id) el.currentTime = t + 0.001;
    else seekTime(id, t);
  }, [seekTime]);

  const time = useCallback((id: string): number | null => {
    const el = els.current.get(id);
    if (!el || (playing.current !== id && !el.currentTime)) return null;
    // While playing, a video's clock runs ahead of the frame on screen by less than a frame.
    return el instanceof HTMLVideoElement && playing.current !== id ? (shownTime.get(el) ?? el.currentTime) : el.currentTime;
  }, []);

  const register = useCallback((id: string, el: HTMLMediaElement | null) => {
    if (!el) {
      els.current.delete(id);
      at.current.delete(id);
      if (playing.current === id) setPlaying(null);
      return;
    }
    els.current.set(id, el);
    const t = wanted.current.get(id);
    if (t !== undefined) {
      wanted.current.delete(id);
      show(id, el, t);
    }
    el.onseeked = () => {
      const t = queued.get(el);
      if (t === undefined) return;
      queued.delete(el);
      el.currentTime = t;
    };
    el.onended = () => {
      if (playing.current !== id) return;
      // Loop on, or a range: it starts over instead of stopping.
      const to = wrapTo(el.duration, el.duration, videoPrefs.get(id));
      if (to !== null) {
        el.currentTime = to + 0.001;
        void el.play().catch(() => pause(id));
        return;
      }
      pause(id);
    };
  }, [pause, setPlaying, show]);

  return useMemo(
    () => ({ playingId, touched, toggle, stop, step, scrub, register, frameReady, frameTime, seekTime, jump, time }),
    [playingId, touched, toggle, stop, step, scrub, register, frameReady, frameTime, seekTime, jump, time],
  );
}
