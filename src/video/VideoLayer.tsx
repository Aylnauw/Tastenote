import { useContext, useEffect, useRef } from "react";
import { PlaybackContext, shownTime } from "./PlaybackContext";
import { applyPrefs, useVideoPrefs, videoPrefs, wrapTo } from "./prefs";

type Props = {
  id: string;
  play: string;
  poster: string;
  /** Called with the mediaTime and duration of every frame the video puts on screen. */
  onTime(t: number, duration: number): void;
  /** Show the video's own frame at once, not the poster: what is pinned must be what is seen. */
  still: boolean;
  /** The video's own pixel size, once known. */
  onSize(w: number, h: number): void;
};

/** The card's original video, laid over its picture at the same size. */
export function VideoLayer({ id, play, poster, still, onTime, onSize }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const { register } = useContext(PlaybackContext);
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  // Speed, sound, loop and range set in the viewer or the right panel (1.1.5).
  const prefs = useVideoPrefs(id);
  useEffect(() => {
    if (ref.current) applyPrefs(ref.current, prefs);
  }, [prefs]);

  useEffect(() => {
    register(id, ref.current);
    return () => register(id, null);
  }, [id, register]);

  // The frame number comes from the frame actually shown (same method as the M0 spike).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let handle = 0;
    const onFrame: VideoFrameRequestCallback = (_now, meta) => {
      shownTime.set(el, meta.mediaTime);
      onTimeRef.current(meta.mediaTime, el.duration);
      if (!el.paused) {
        const to = wrapTo(meta.mediaTime, el.duration, videoPrefs.get(id));
        if (to !== null) el.currentTime = to + 0.001;
      }
      handle = el.requestVideoFrameCallback(onFrame);
    };
    handle = el.requestVideoFrameCallback(onFrame);
    return () => el.cancelVideoFrameCallback(handle);
  }, [play, id]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !still) return;
    const first = () => {
      if (el.paused && el.currentTime === 0) el.currentTime = 0.001;
    };
    if (el.readyState >= 1) first();
    else el.addEventListener("loadedmetadata", first, { once: true });
    return () => el.removeEventListener("loadedmetadata", first);
  }, [still, play]);

  return <video ref={ref} className="video-layer" src={play} poster={poster || undefined} muted playsInline preload="metadata" onLoadedMetadata={(e) => onSize(e.currentTarget.videoWidth, e.currentTarget.videoHeight)} />;
}

/** A video pin on the timeline: where it is (0..1) and whether its card is open. */
export type Tick = { id: string; at: number; kind: "steal" | "skip"; label: string; on: boolean };
type ScrubProps = { id: string; progress: number; ticks: Tick[]; onTick(pin: string): void };

/** Thin timeline under a selected video card; pressing pauses and every move seeks. */
export function Scrub({ id, progress, ticks, onTick }: ScrubProps) {
  const { scrub } = useContext(PlaybackContext);
  const seek = (el: HTMLElement, clientX: number) => {
    const r = el.getBoundingClientRect();
    scrub(id, r.width > 0 ? (clientX - r.left) / r.width : 0);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    seek(el, e.clientX);
    const move = (ev: PointerEvent) => seek(el, ev.clientX);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const pct = `${Math.min(1, Math.max(0, progress)) * 100}%`;
  return (
    <div className="scrub nodrag nopan" onPointerDown={onPointerDown}>
      <div className="scrub-track">
        <div className="scrub-fill" style={{ width: pct }} />
      </div>
      {ticks.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`pin-tick ${t.kind}${t.on ? " on" : ""}`}
          style={{ left: `${Math.min(1, Math.max(0, t.at)) * 100}%` }}
          aria-label={t.label}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onTick(t.id); }}
        />
      ))}
    </div>
  );
}
