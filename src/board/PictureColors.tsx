import { useEffect, useState } from "react";
import { type Hex, mainColors } from "./model/color";
import { usePalette } from "./StyleControls";

/** The main colors of the picture at `src`, read at 64 px. Rejects when the picture cannot be read. */
export async function colorsOfPicture(src: string, count = 6): Promise<Hex[]> {
  const blob = await (await fetch(src)).blob();
  const bitmap = await createImageBitmap(blob, { resizeWidth: 64, resizeHeight: 64, resizeQuality: "low" });
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return mainColors(ctx.getImageData(0, 0, 64, 64).data, count);
}

type State = { src: string; colors: Hex[] } | { src: string; failed: true } | null;

/**
 * Right-panel row of a card with a picture: "Take colors" reads its main colors, shows them and
 * puts them in the palette. A press on one copies its hex.
 */
export function PictureColors({ src, onCopied }: { src: string; onCopied(text: string): void }) {
  const [, palette] = usePalette();
  const [state, setState] = useState<State>(null);
  const [busy, setBusy] = useState(false);
  // Another card: what was read belongs to the old one.
  useEffect(() => setState(null), [src]);
  const take = () => {
    setBusy(true);
    colorsOfPicture(src)
      .then((colors) => {
        setState({ src, colors });
        if (colors.length > 0) palette.add(colors);
      })
      .catch(() => setState({ src, failed: true }))
      .finally(() => setBusy(false));
  };
  const shown = state && state.src === src ? state : null;
  return (
    <>
      <span className="insp-label">Colors</span>
      {shown && "colors" in shown ? (
        <div className="pic-colors" aria-label="Main colors, added to the palette">
          {shown.colors.map((c) => (
            <button key={c} type="button" title={`${c} (press to copy)`} aria-label={`Copy ${c}`} onClick={() => void navigator.clipboard?.writeText(c).then(() => onCopied(`Copied ${c}`), () => {})}>
              <span style={{ background: c }} />
              <code>{c}</code>
            </button>
          ))}
        </div>
      ) : (
        <button type="button" className="cl-undo" disabled={busy} onClick={take}>
          {busy ? "Reading…" : shown ? "Couldn't read its colors. Try again" : "Take colors into the palette"}
        </button>
      )}
    </>
  );
}
