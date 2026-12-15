// A sound card's body (M13, look A): play, the line to jump along, where it is and how long it is.
// One card plays at a time, videos included (PlaybackContext).

import { useContext, useEffect, useRef, useState } from "react";
import { PlaybackContext } from "../video/PlaybackContext";
import { lengthText } from "../video/playback";
import { JUMP_SECONDS } from "./jump";
import "./audio.css";

type Props = {
  id: string;
  name: string;
  /** The file's address; absent while there is nothing to play. */
  play?: string;
  missing?: boolean;
  copying?: boolean;
  onLength(seconds: number): void;
};

export function AudioCard({ id, name, play, missing, copying, onLength }: Props) {
  const audio = useRef<HTMLAudioElement>(null);
  const { register, toggle, playingId } = useContext(PlaybackContext);
  const playing = playingId === id;
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const ready = !!play && !missing && !copying;

  useEffect(() => {
    if (!ready) return;
    register(id, audio.current);
    return () => register(id, null);
  }, [id, register, ready, play]);

  // `timeupdate` comes a few times a second: while playing the line moves with every frame.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const follow = () => {
      setAt(audio.current?.currentTime ?? 0);
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const jump = (to: number) => {
    const el = audio.current;
    if (!el || !(length > 0)) return;
    const t = Math.min(length, Math.max(0, to));
    el.currentTime = t;
    setAt(t);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const to = (clientX: number) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) jump(((clientX - r.left) / r.width) * length);
    };
    to(e.clientX);
    const move = (ev: PointerEvent) => to(ev.clientX);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const to = e.key === "ArrowLeft" ? at - JUMP_SECONDS : e.key === "ArrowRight" ? at + JUMP_SECONDS : e.key === "Home" ? 0 : e.key === "End" ? length : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    jump(to);
  };

  if (copying || missing) {
    return (
      <div className="audio is-off">
        <span>{copying ? "Copying" : "Missing"}</span>
      </div>
    );
  }
  const part = length > 0 ? Math.min(1, at / length) : 0;
  return (
    <div className="audio">
      {play && (
        <audio
          ref={audio}
          src={play}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (!Number.isFinite(d)) return;
            setLength(d);
            onLength(d);
          }}
          onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        />
      )}
      {/* The press also reaches the card and selects it: a card that is not selected does not keep playing. */}
      <button type="button" className={playing ? "audio-play is-playing nodrag nopan" : "audio-play nodrag nopan"} aria-label={playing ? `Pause ${name}` : `Play ${name}`} title={playing ? "Pause (Space)" : "Play (Space)"} disabled={!ready} onClick={() => toggle(id)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={playing ? "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" : "M8 5.5v13l11-6.5z"} />
        </svg>
      </button>
      <div className="audio-rest">
        <div
          className="audio-line nodrag nopan"
          role="slider"
          tabIndex={0}
          aria-label={`Place in ${name}`}
          aria-valuemin={0}
          aria-valuemax={Math.round(length)}
          aria-valuenow={Math.round(at)}
          aria-valuetext={`${lengthText(at)} of ${lengthText(length)}`}
          onPointerDown={onPointerDown}
          onKeyDown={onKeyDown}
        >
          <div className="audio-track">
            <i style={{ width: `${part * 100}%` }} />
          </div>
        </div>
        <div className="audio-times">
          <span>{lengthText(at)}</span>
          <span>{length > 0 ? lengthText(length) : ""}</span>
        </div>
      </div>
    </div>
  );
}
