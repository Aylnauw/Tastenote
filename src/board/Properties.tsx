import { useEffect, useState } from "react";
import { Icon, type IconName } from "./icons";
import { SlideThumb } from "./SlideThumb";
import { RATES, rateText, useVideoPrefs, videoPrefs } from "../video/prefs";
import type { AlignTo, SpreadAlong } from "./model/arrange";
import type { Rect } from "./model/rects";

/** What can be typed in: a place, and a size where the item has one of its own. `keepsShape`: W and H move together. */
export type Geometry = { rect: Rect; sized: boolean; keepsShape: boolean };
export type GeometryPatch = Partial<Rect>;

/** One number field: Enter or leaving it sets the value; Esc puts the old one back. */
function NumField({ label, value, onSet, disabled }: { label: string; value: number; onSet: (v: number) => void; disabled?: boolean }) {
  const [text, setText] = useState(String(Math.round(value)));
  // A change from elsewhere (a drag) shows at once, unless the field is being typed in.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!typing) setText(String(Math.round(value)));
  }, [value, typing]);
  const commit = () => {
    setTyping(false);
    const v = Number(text.replace(",", "."));
    if (Number.isFinite(v) && Math.round(v) !== Math.round(value)) onSet(v);
    else setText(String(Math.round(value)));
  };
  return (
    <label className="num">
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label === "X" || label === "Y" ? `${label} position` : label === "W" ? "Width" : "Height"}
        value={text}
        disabled={disabled}
        onFocus={(e) => { setTyping(true); e.currentTarget.select(); }}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setText(String(Math.round(value)));
            setTyping(false);
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
          }
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const step = (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
            const v = Math.round(Number(text) || value) + step;
            setText(String(v));
            onSet(v);
          }
        }}
      />
    </label>
  );
}

/** Place, size and lock of one selected item. */
export function GeometryRows({ geo, locked, onSet, onLock }: { geo: Geometry; locked: boolean; onSet: (p: GeometryPatch) => void; onLock: (locked: boolean) => void }) {
  const { rect } = geo;
  return (
    <>
      <span className="insp-label">Position and size</span>
      <div className="geo">
        <NumField label="X" value={rect.x} onSet={(x) => onSet({ x })} disabled={locked} />
        <NumField label="Y" value={rect.y} onSet={(y) => onSet({ y })} disabled={locked} />
        {geo.sized && <NumField label="W" value={rect.w} onSet={(w) => onSet({ w: Math.max(16, w) })} disabled={locked} />}
        {geo.sized && <NumField label="H" value={rect.h} onSet={(h) => onSet({ h: Math.max(16, h) })} disabled={locked} />}
      </div>
      <LockSwitch locked={locked} onLock={onLock} />
    </>
  );
}

export function LockSwitch({ locked, onLock, label = "Locked" }: { locked: boolean; onLock: (locked: boolean) => void; label?: string }) {
  return (
    <button type="button" className="insp-switch" role="switch" aria-checked={locked} title="A locked item cannot be moved, resized or deleted" onClick={() => onLock(!locked)}>
      <Icon name={locked ? "lock" : "unlock"} />
      <span>{label}</span>
      <i />
    </button>
  );
}

const ALIGNS: { to: AlignTo; icon: IconName; name: string }[] = [
  { to: "left", icon: "edgeL", name: "Align left" },
  { to: "center", icon: "edgeC", name: "Align centers" },
  { to: "right", icon: "edgeR", name: "Align right" },
  { to: "top", icon: "edgeT", name: "Align top" },
  { to: "middle", icon: "edgeM", name: "Align middles" },
  { to: "bottom", icon: "edgeB", name: "Align bottom" },
];

/** Align and spread for two or more items, and lock for all of them. */
export function ArrangeRows({ count, canSpread, locked, onAlign, onSpread, onLock }: { count: number; canSpread: boolean; locked: boolean | "some"; onAlign: (to: AlignTo) => void; onSpread: (along: SpreadAlong) => void; onLock: (locked: boolean) => void }) {
  return (
    <>
      {count > 0 && (
        <>
          <span className="insp-label">Align</span>
          <div className="arrange">
            {ALIGNS.map((a) => (
              <button key={a.to} type="button" aria-label={a.name} title={a.name} onClick={() => onAlign(a.to)}>
                <Icon name={a.icon} />
              </button>
            ))}
            <i />
            <button type="button" aria-label="Spread across" title={canSpread ? "Equal room across" : "Equal room across: needs three or more"} disabled={!canSpread} onClick={() => onSpread("x")}>
              <Icon name="spreadX" />
            </button>
            <button type="button" aria-label="Spread down" title={canSpread ? "Equal room down" : "Equal room down: needs three or more"} disabled={!canSpread} onClick={() => onSpread("y")}>
              <Icon name="spreadY" />
            </button>
          </div>
        </>
      )}
      <LockSwitch locked={locked === true} onLock={onLock} label={locked === "some" ? "Some locked" : "Locked"} />
    </>
  );
}

/** Flip and black and white of a picture or video card: how it is shown, the file stays as it is. */
export function ViewToggles({ flip, gray, onSet }: { flip: boolean; gray: boolean; onSet: (p: { flip?: boolean; gray?: boolean }) => void }) {
  return (
    <>
      <span className="insp-label">View</span>
      {/* Two separate switches, like Loop and Sound: both can be on. */}
      <button type="button" className="insp-switch" role="switch" aria-checked={flip} title="Mirror left to right" onClick={() => onSet({ flip: !flip })}>
        <Icon name="flip" />
        <span>Flip</span>
        <i />
      </button>
      <button type="button" className="insp-switch" role="switch" aria-checked={gray} title="Black and white, to judge values" onClick={() => onSet({ gray: !gray })}>
        <Icon name="gray" />
        <span>Black and white</span>
        <i />
      </button>
    </>
  );
}

/** A video card's playing on the board (1.1.5): speed, loop and sound for this session, and the video view. */
export function VideoRows({ id, onOpen }: { id: string; onOpen: () => void }) {
  const p = useVideoPrefs(id);
  return (
    <>
      <span className="insp-label">Playback</span>
      <div className="seg" role="radiogroup" aria-label="Speed">
        <SlideThumb selector="button.on" />
        {RATES.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={p.rate === r} className={p.rate === r ? "on" : undefined} onClick={() => videoPrefs.set(id, { rate: r })}>{rateText(r)}</button>
        ))}
      </div>
      <button type="button" className="insp-switch" role="switch" aria-checked={p.loop || !!p.range} title={p.range ? "Loops its range; set in the video view" : "Start over at the end"} onClick={() => videoPrefs.set(id, p.range ? { range: null, loop: false } : { loop: !p.loop })}>
        <Icon name="loop" />
        <span>{p.range ? "Loop range" : "Loop"}</span>
        <i />
      </button>
      <button type="button" className="insp-switch" role="switch" aria-checked={p.sound} onClick={() => videoPrefs.set(id, { sound: !p.sound })}>
        <Icon name={p.sound ? "sound" : "mute"} />
        <span>Sound</span>
        <i />
      </button>
      <button type="button" className="cl-undo" onClick={onOpen}>Open video view</button>
    </>
  );
}
