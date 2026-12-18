import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../board/icons";
import { pinTimeText } from "../board/model/pins";
import type { MediaData } from "../board/types";
import { isComposingKey } from "../board/uiState";
import { badgeText, frameOf, timeOf } from "./playback";
import { applyPrefs, RATES, rateText, setRangeEnd, stepRate, useVideoPrefs, videoPrefs, wrapTo } from "./prefs";

type Props = {
  id: string;
  data: MediaData;
  /** Where the card was: the viewer starts there. */
  from: number;
  /** Closes; `at` is where the viewer stopped, for the card to show. */
  onClose(at: number): void;
};

const FALLBACK_FPS = 30;

/**
 * A video card, large over the board (1.1.5): frame steps, speed, loop and a range to loop in, sound, its pins on
 * the timeline. Its own player; the card shows the frame the viewer stopped on.
 */
export function VideoViewer({ id, data, from, onClose }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const prefs = useVideoPrefs(id);
  const [t, setT] = useState(from);
  const [duration, setDuration] = useState(data.video?.duration ?? 0);
  const [playing, setPlaying] = useState(false);
  const fps = data.video?.fps ?? FALLBACK_FPS;
  const frames = data.video?.frames ?? Math.max(1, Math.round(duration * fps));
  const frame = frameOf(t, fps, frames);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const close = useCallback(() => closeRef.current(ref.current?.currentTime ?? t), [t]);

  useEffect(() => {
    if (ref.current) applyPrefs(ref.current, prefs);
  }, [prefs]);

  // The time of the frame on screen, every frame; loop and range keep it in bounds.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let handle = 0;
    const onFrame: VideoFrameRequestCallback = (_now, meta) => {
      setT(meta.mediaTime);
      if (!el.paused) {
        const to = wrapTo(meta.mediaTime, el.duration, videoPrefs.get(id));
        if (to !== null) el.currentTime = to + 0.001;
      }
      handle = el.requestVideoFrameCallback(onFrame);
    };
    handle = el.requestVideoFrameCallback(onFrame);
    return () => el.cancelVideoFrameCallback(handle);
  }, [id]);

  const seek = useCallback((to: number) => {
    const el = ref.current;
    if (!el) return;
    const end = el.duration > 0 ? el.duration : duration;
    const at = Math.min(Math.max(0, to), Math.max(0, end - 0.001));
    el.currentTime = at + 0.001;
    setT(at);
  }, [duration]);

  const toggle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    const p = videoPrefs.get(id);
    if (p.range && (el.currentTime < p.range[0] || el.currentTime >= p.range[1] - 0.01)) el.currentTime = p.range[0] + 0.001;
    else if (el.ended || (el.duration > 0 && el.currentTime >= el.duration - 0.01)) el.currentTime = 0;
    void el.play().catch(() => setPlaying(false));
  }, [id]);

  const step = useCallback((n: number) => {
    const el = ref.current;
    if (!el) return;
    el.pause();
    const now = frameOf(el.currentTime, fps, frames);
    seek(timeOf(Math.min(frames - 1, Math.max(0, now + n)), fps));
  }, [fps, frames, seek]);

  const mark = useCallback((end: "in" | "out") => {
    const el = ref.current;
    const at = el?.currentTime ?? t;
    videoPrefs.set(id, { range: setRangeEnd(videoPrefs.get(id).range, end, at, el?.duration || duration, 1 / fps) });
  }, [id, t, duration, fps]);

  // The viewer takes the keyboard while it is open; the board hears none of it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Nothing reaches the board under the viewer (Delete, tool keys, ⌘Z); Tab still moves between the buttons.
      if (e.key !== "Tab") e.stopPropagation();
      if (isComposingKey(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.code;
      const done = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === "Escape") return done(), close();
      if (k === "Space" && !(e.target as Element)?.closest?.("button")) return done(), toggle();
      if (k === "Comma") return done(), step(e.shiftKey ? -10 : -1);
      if (k === "Period") return done(), step(e.shiftKey ? 10 : 1);
      if (k === "BracketLeft") return done(), mark("in");
      if (k === "BracketRight") return done(), mark("out");
      if (k === "Backslash") return done(), videoPrefs.set(id, { range: null });
      if (k === "KeyL") {
        const p = videoPrefs.get(id);
        return done(), videoPrefs.set(id, p.range ? { range: null, loop: false } : { loop: !p.loop });
      }
      if (k === "KeyM") return done(), videoPrefs.set(id, { sound: !videoPrefs.get(id).sound });
      if (k === "Minus") return done(), videoPrefs.set(id, { rate: stepRate(videoPrefs.get(id).rate, -1) });
      if (k === "Equal") return done(), videoPrefs.set(id, { rate: stepRate(videoPrefs.get(id).rate, 1) });
      if (k === "ArrowLeft") return done(), seek((ref.current?.currentTime ?? t) - (e.shiftKey ? 5 : 1));
      if (k === "ArrowRight") return done(), seek((ref.current?.currentTime ?? t) + (e.shiftKey ? 5 : 1));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close, toggle, step, mark, seek, id, t]);

  // Pressing the timeline seeks; dragging scrubs.
  const track = useRef<HTMLDivElement>(null);
  const seekAtX = (clientX: number) => {
    const r = track.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    seek(((clientX - r.left) / r.width) * (ref.current?.duration || duration));
  };
  const onTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    ref.current?.pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    seekAtX(e.clientX);
  };

  const len = duration > 0 ? duration : 1;
  const pct = (s: number) => `${Math.min(100, Math.max(0, (s / len) * 100))}%`;
  const pinsOnTime = (data.pins ?? []).filter((p) => p.t !== undefined);

  return createPortal(
    <div className="vv-scrim" role="dialog" aria-modal="true" aria-label={`${data.name}, video view`} onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="vv">
        <header className="vv-head">
          <span className="vv-name">{data.name}</span>
          <span className="vv-frame">{badgeText(frame, frames)} · {pinTimeText(t)}{duration > 0 ? ` / ${pinTimeText(duration)}` : ""}</span>
          <button type="button" className="vv-close" aria-label="Close (Esc)" title="Close (Esc)" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <div className={["vv-stage", data.flip && "is-flip", data.gray && "is-gray"].filter(Boolean).join(" ")}>
          <video
            ref={ref}
            src={data.play}
            poster={data.src || undefined}
            playsInline
            muted={!prefs.sound}
            preload="auto"
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration);
              e.currentTarget.currentTime = from + 0.001;
              applyPrefs(e.currentTarget, videoPrefs.get(id));
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              const el = ref.current;
              const to = el ? wrapTo(el.duration, el.duration, videoPrefs.get(id)) : null;
              if (el && to !== null) {
                el.currentTime = to + 0.001;
                void el.play();
              } else setPlaying(false);
            }}
            onClick={toggle}
          />
        </div>
        <div ref={track} className="vv-track" onPointerDown={onTrackDown} onPointerMove={(e) => e.buttons === 1 && seekAtX(e.clientX)} role="slider" aria-label="Time" aria-valuemin={0} aria-valuemax={Math.round(len)} aria-valuenow={Math.round(t)} aria-valuetext={pinTimeText(t)} tabIndex={-1}>
          <div className="vv-rail" />
          {prefs.range && <div className="vv-range" style={{ left: pct(prefs.range[0]), width: `calc(${pct(prefs.range[1])} - ${pct(prefs.range[0])})` }} />}
          <div className="vv-fill" style={{ width: pct(t) }} />
          {pinsOnTime.map((p) => (
            <button key={p.id} type="button" className={`pin-tick ${p.kind}`} style={{ left: pct(p.t!) }} aria-label={`${p.kind === "steal" ? "Steal" : "Skip"} at ${pinTimeText(p.t!)}: ${p.text}`} title={p.text} onPointerDown={(e) => e.stopPropagation()} onClick={() => { ref.current?.pause(); seek(p.t!); }} />
          ))}
          <div className="vv-head-mark" style={{ left: pct(t) }} />
        </div>
        <div className="vv-bar">
          <div className="vv-group">
            <button type="button" aria-label="Back 10 frames" title="Back 10 frames (⇧,)" onClick={() => step(-10)}><Icon name="stepBack" /></button>
            <button type="button" aria-label="Back 1 frame" title="Back 1 frame (,)" onClick={() => step(-1)}><Icon name="back" /></button>
            <button type="button" className="vv-play" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause (Space)" : "Play (Space)"} onClick={toggle}><Icon name={playing ? "pause" : "play"} weight="fill" /></button>
            <button type="button" aria-label="Forward 1 frame" title="Forward 1 frame (.)" onClick={() => step(1)}><Icon name="fwd" /></button>
            <button type="button" aria-label="Forward 10 frames" title="Forward 10 frames (⇧.)" onClick={() => step(10)}><Icon name="stepFwd" /></button>
            <i className="vv-sep" />
            <button type="button" aria-pressed={prefs.sound} className={prefs.sound ? "on" : undefined} title={prefs.sound ? "Sound on (M)" : "Sound off (M)"} onClick={() => videoPrefs.set(id, { sound: !prefs.sound })}>
              <Icon name={prefs.sound ? "sound" : "mute"} />
              Sound
            </button>
          </div>
          <div className="vv-group vv-rates" role="radiogroup" aria-label="Speed">
            {RATES.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={prefs.rate === r} className={prefs.rate === r ? "on" : undefined} title={`Speed ${rateText(r)} (- and =)`} onClick={() => videoPrefs.set(id, { rate: r })}>{rateText(r)}</button>
            ))}
          </div>
          <div className="vv-group">
            <button type="button" aria-pressed={prefs.loop || !!prefs.range} className={prefs.loop || prefs.range ? "on" : undefined} title={prefs.range ? "Looping the range. Turn off (L)" : "Loop (L)"} onClick={() => videoPrefs.set(id, prefs.range ? { range: null, loop: false } : { loop: !prefs.loop })}><Icon name="loop" />Loop</button>
            <button type="button" title="Loop from here ([)" onClick={() => mark("in")}>In</button>
            <button type="button" title="Loop up to here (])" onClick={() => mark("out")}>Out</button>
            {prefs.range && (
              <button type="button" className="on" title={`Looping ${pinTimeText(prefs.range[0])} to ${pinTimeText(prefs.range[1])}. Clear (\\)`} onClick={() => videoPrefs.set(id, { range: null })}>
                {pinTimeText(prefs.range[0])}–{pinTimeText(prefs.range[1])}
                <Icon name="close" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
