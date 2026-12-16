import type { StylePatch } from "./model/edit";
import { SlideThumb } from "./SlideThumb";
import { ARROW_DASHES, ARROW_PATHS, INK_COLORS, MEMO_COLORS, STROKE_WIDTHS, TEXT_SIZES, type ArrowStyle, type BoardNode } from "./types";

const title = (s: string) => s[0].toUpperCase() + s.slice(1);

/** One row of color dots; a ring slides to the chosen one. */
function Colors<T extends string>({ label, values, value, dot, onPick }: { label: string; values: readonly T[]; value: T | undefined; dot: (v: T) => string; onPick: (v: T) => void }) {
  return (
    <>
      <span className="insp-label">{label}</span>
      <div className="style-row" role="radiogroup" aria-label={label}>
        <SlideThumb selector="button.on" />
        {values.map((v) => (
          <button key={v} type="button" role="radio" aria-checked={v === value} aria-label={title(v)} title={title(v)} className={v === value ? "on" : undefined} onClick={() => onPick(v)}>
            <span className={`dot ${dot(v)}`} />
          </button>
        ))}
      </div>
    </>
  );
}

/** A segmented choice; the fill slides to the chosen segment. */
export function Segments<T extends string>({ label, values, value, show, onPick }: { label: string; values: T[]; value: T | undefined; show: (v: T) => React.ReactNode; onPick: (v: T) => void }) {
  return (
    <>
      <span className="insp-label">{label}</span>
      <div className="seg" role="radiogroup" aria-label={label}>
        <SlideThumb selector="button.on" />
        {values.map((v) => (
          <button key={v} type="button" role="radio" aria-checked={v === value} aria-label={title(v)} title={title(v)} className={v === value ? "on" : undefined} onClick={() => onPick(v)}>
            {show(v)}
          </button>
        ))}
      </div>
    </>
  );
}

const LINE_PX = { thin: 1, medium: 2, thick: 4 } as const;
const SIZE_LABEL = { small: "S", medium: "M", large: "L" } as const;

/** Inspector rows for a memo, text, shape or pen stroke. */
export function StyleControls({ node, onStyle }: { node: BoardNode; onStyle: (id: string, patch: StylePatch) => void }) {
  const set = (patch: StylePatch) => onStyle(node.id, patch);
  if (node.type === "memo" && !node.data.look) {
    return <Colors label="Color" values={MEMO_COLORS} value={node.data.color ?? "blue"} dot={(c) => `c-${c}`} onPick={(color) => set({ color })} />;
  }
  if (node.type !== "memo" && node.type !== "ink") return null;
  const d = node.data;
  const isText = node.type === "memo" && node.data.look === "text";
  return (
    <>
      <Colors label="Color" values={INK_COLORS} value={d.ink ?? "white"} dot={(c) => `ink-${c}`} onPick={(ink) => set({ ink })} />
      {isText ? (
        <Segments label="Size" values={TEXT_SIZES} value={node.type === "memo" ? (node.data.size ?? "medium") : "medium"} show={(v) => SIZE_LABEL[v]} onPick={(size) => set({ size })} />
      ) : (
        <Segments label="Stroke" values={STROKE_WIDTHS} value={d.width ?? "medium"} show={(v) => <span className="line" style={{ height: LINE_PX[v] }} />} onPick={(width) => set({ width })} />
      )}
    </>
  );
}

const PATH_ICON = { elbow: "M2 13h7a3 3 0 003-3V6a3 3 0 013-3h9", curved: "M2 13C15 13 11 3 24 3", straight: "M2 13L24 3" } as const;
const DASH_ICON = { solid: undefined, dashed: "5 4.5", dotted: "0.1 5.4" } as const;

/** Inspector rows for one or more arrows. A row with no choice marked: the arrows differ there. `onAll` is absent when these are all the board's arrows, or look like the rest. */
export function ArrowControls({ look, onStyle, onAll }: { look: ArrowStyle; onStyle: (patch: ArrowStyle) => void; onAll?: () => void }) {
  return (
    <>
      <Segments label="Shape" values={ARROW_PATHS} value={look.path} show={(v) => <svg viewBox="0 0 26 16" aria-hidden="true"><path d={PATH_ICON[v]} /></svg>} onPick={(path) => onStyle({ path })} />
      <Colors label="Color" values={INK_COLORS} value={look.color} dot={(c) => `ink-${c}`} onPick={(color) => onStyle({ color })} />
      <Segments label="Stroke" values={STROKE_WIDTHS} value={look.weight} show={(v) => <span className="line" style={{ height: LINE_PX[v] }} />} onPick={(weight) => onStyle({ weight })} />
      <Segments label="Line" values={ARROW_DASHES} value={look.dash} show={(v) => <svg viewBox="0 0 26 16" aria-hidden="true"><path d="M2 8h22" strokeDasharray={DASH_ICON[v]} /></svg>} onPick={(dash) => onStyle({ dash })} />
      {onAll && <button type="button" className="cl-undo" onClick={onAll}>Use for all arrows</button>}
    </>
  );
}
