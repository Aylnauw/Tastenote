import type { StylePatch } from "./model/edit";
import { useEffect, useState } from "react";
import { SlideThumb } from "./SlideThumb";
import { Icon } from "./icons";
import { addToPalette, type Hex, isHex, paletteColors, removeFromPalette, toHex } from "./model/color";
import { ARROW_DASHES, ARROW_PATHS, INK_COLORS, MEMO_COLORS, SHAPE_FILLS, SHAPE_FORMS, STROKE_WIDTHS, TEXT_ALIGNS, TEXT_FONTS, TEXT_SIZES, type ArrowStyle, type BoardNode, type MemoData, type ShapeForm, type TextFont } from "./types";
import { FormIcon } from "./nodes/shapeForms";

const title = (s: string) => s[0].toUpperCase() + s.slice(1);

/** One row of color dots; a ring slides to the chosen one. A hex value is a custom color: no dot of the row is on, the custom row shows it. */
function Colors<T extends string>({ label, values, value, dot, onPick }: { label: string; values: readonly T[]; value: T | Hex | undefined; dot: (v: T) => string; onPick: (v: T | Hex) => void }) {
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
      <CustomColors label={label} value={value} onPick={onPick} />
    </>
  );
}

const PALETTE_EVENT = "tastenote:palette";
/** Middle gray, the picker's start when nothing custom is chosen. */
const GRAY = toHex("888")!;

/** The saved palette, the same in every row that shows it. */
export function usePalette(): [Hex[], { add(hex: Hex | Hex[]): void; remove(hex: Hex): void }] {
  const [palette, setPalette] = useState<Hex[]>(() => paletteColors());
  useEffect(() => {
    const sync = () => setPalette(paletteColors());
    window.addEventListener(PALETTE_EVENT, sync);
    return () => window.removeEventListener(PALETTE_EVENT, sync);
  }, []);
  const tell = () => window.dispatchEvent(new Event(PALETTE_EVENT));
  return [palette, { add: (hex) => { setPalette(addToPalette(hex)); tell(); }, remove: (hex) => { setPalette(removeFromPalette(hex)); tell(); } }];
}

/**
 * The user's palette under a color row: a click uses a color; "+" opens the color picker and a
 * hex field, and what is applied there joins the palette. A custom color in use and not in the
 * palette shows first, so the row always says what is chosen.
 */
export function CustomColors({ label, value, onPick }: { label: string; value: string | undefined; onPick: (hex: Hex) => void }) {
  const [palette, edit] = usePalette();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string>(isHex(value) ? value : "#");
  const shown = isHex(value) && !palette.includes(value) ? [value, ...palette] : palette;
  const typed = toHex(draft);
  const apply = () => {
    if (!typed) return;
    edit.add(typed);
    onPick(typed);
    setOpen(false);
  };
  return (
    <>
      <div className="custom-colors" role="radiogroup" aria-label={`${label}: palette`}>
        {shown.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === value}
            aria-label={c}
            title={palette.includes(c) ? `${c} (right-click to remove from the palette)` : c}
            className={c === value ? "on" : undefined}
            onClick={() => onPick(c)}
            onContextMenu={(e) => {
              e.preventDefault();
              if (palette.includes(c)) edit.remove(c);
            }}
          >
            <span className="dot" style={{ background: c }} />
          </button>
        ))}
        <button type="button" className="custom-add" aria-label={`Custom ${label.toLowerCase()}`} title="Pick a color for the palette" aria-expanded={open} onClick={() => { setDraft(isHex(value) ? value : "#"); setOpen(!open); }}>
          <Icon name="plus" />
        </button>
      </div>
      {open && (
        <div className="hex-edit">
          <input type="color" aria-label="Pick a color" value={(typed ?? GRAY).toLowerCase()} onChange={(e) => setDraft(e.currentTarget.value.toUpperCase())} />
          <input
            type="text"
            aria-label="Hex color"
            spellCheck={false}
            autoFocus
            maxLength={7}
            value={draft}
            aria-invalid={draft.length > 1 && !typed}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") apply();
              if (e.key === "Escape") setOpen(false);
            }}
          />
          <button type="button" className="hex-apply" disabled={!typed} onClick={apply}>Add</button>
          {isHex(value) && palette.includes(value) && (
            <button type="button" className="hex-apply is-danger" title="Take this color out of the palette" onClick={() => edit.remove(value)}>Remove</button>
          )}
        </div>
      )}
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
const SIZE_LABEL = { small: "S", medium: "M", large: "L", xlarge: "XL" } as const;
const FORM_NAME: Record<ShapeForm, string> = { rect: "Box", ellipse: "Ellipse", diamond: "Diamond", triangle: "Triangle", hexagon: "Hexagon", star: "Star", arrow: "Arrow", bubble: "Speech bubble" };
const ALIGN_ICON = { left: "lines", center: "alignC", right: "alignR" } as const;
const FONT_NAME: Record<TextFont, string> = { sans: "Sans", serif: "Serif", mono: "Mono", hand: "Hand" };

/** The outline of a shape: eight forms in two rows. */
function Forms({ value, onPick }: { value: ShapeForm; onPick: (f: ShapeForm) => void }) {
  return (
    <>
      <span className="insp-label">Form</span>
      <div className="form-grid" role="radiogroup" aria-label="Form">
        {SHAPE_FORMS.map((f) => (
          <button key={f} type="button" role="radio" aria-checked={f === value} aria-label={FORM_NAME[f]} title={FORM_NAME[f]} className={f === value ? "on" : undefined} onClick={() => onPick(f)}>
            <FormIcon form={f} />
          </button>
        ))}
      </div>
    </>
  );
}

/** Size, bold / italic / underline, alignment and typeface of a note, text or shape. */
function TextControls({ data, look, set }: { data: MemoData; look: "note" | "text" | "shape"; set: (p: StylePatch) => void }) {
  const marks = [
    { key: "bold", icon: "bold", name: "Bold" },
    { key: "italic", icon: "italic", name: "Italic" },
    { key: "under", icon: "under", name: "Underline" },
  ] as const;
  const align = data.align ?? (look === "shape" ? "center" : "left");
  return (
    <>
      <Segments label="Text size" values={TEXT_SIZES} value={data.size ?? "medium"} show={(v) => SIZE_LABEL[v]} onPick={(size) => set({ size })} />
      <span className="insp-label">Text</span>
      <div className="text-row">
        <div className="seg seg-toggles" role="group" aria-label="Text marks">
          {marks.map((m) => (
            <button key={m.key} type="button" aria-pressed={!!data[m.key]} aria-label={m.name} title={m.name} className={data[m.key] ? "on" : undefined} onClick={() => set({ [m.key]: !data[m.key] })}>
              <Icon name={m.icon} weight={data[m.key] ? "fill" : "regular"} />
            </button>
          ))}
        </div>
        <div className="seg" role="radiogroup" aria-label="Align">
          <SlideThumb selector="button.on" />
          {TEXT_ALIGNS.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={a === align} aria-label={`Align ${a}`} title={`Align ${a}`} className={a === align ? "on" : undefined} onClick={() => set({ align: a })}>
              <Icon name={ALIGN_ICON[a]} />
            </button>
          ))}
        </div>
      </div>
      <Segments label="Font" values={TEXT_FONTS} value={data.font ?? "sans"} show={(f) => <span className={`font-sample f-${f}`}>{FONT_NAME[f]}</span>} onPick={(font) => set({ font })} />
    </>
  );
}

/** Inspector rows for a memo, text, shape or pen stroke. */
export function StyleControls({ node, onStyle }: { node: BoardNode; onStyle: (id: string, patch: StylePatch) => void }) {
  const set = (patch: StylePatch) => onStyle(node.id, patch);
  if (node.type === "memo" && node.data.look === "emoji") return null;
  if (node.type === "memo" && !node.data.look) {
    return (
      <>
        <Colors label="Color" values={MEMO_COLORS} value={node.data.color ?? "blue"} dot={(c) => `c-${c}`} onPick={(color) => set({ color })} />
        <TextControls data={node.data} look="note" set={set} />
      </>
    );
  }
  if (node.type !== "memo" && node.type !== "ink") return null;
  const d = node.data;
  const color = <Colors label="Color" values={INK_COLORS} value={d.ink ?? "white"} dot={(c) => `ink-${c}`} onPick={(ink) => set({ ink })} />;
  const stroke = <Segments label="Stroke" values={STROKE_WIDTHS} value={d.width ?? "medium"} show={(v) => <span className="line" style={{ height: LINE_PX[v] }} />} onPick={(width) => set({ width })} />;
  if (node.type === "ink") return <>{color}{stroke}</>;
  if (node.data.look === "text") return <>{color}<TextControls data={node.data} look="text" set={set} /></>;
  return (
    <>
      <Forms value={node.data.form ?? "rect"} onPick={(form) => set({ form })} />
      <Segments label="Fill" values={SHAPE_FILLS} value={node.data.fill ?? "none"} show={(f) => <span className={`fill-sample is-${f}`} />} onPick={(fill) => set({ fill })} />
      {color}
      {stroke}
      <TextControls data={node.data} look="shape" set={set} />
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
