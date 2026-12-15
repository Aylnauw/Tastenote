// How big a note has to be to show its text, from the app's CSS (src/board/board.css, .memo). An
// estimate: the server has no fonts, so it counts a little wide.

/** Width of a character in em: Korean, Chinese, Japanese and emoji take a full one. */
function em(c: string): number {
  if (/[ᄀ-ᇿ⺀-퟿豈-﫿︰-￯]|\p{Extended_Pictographic}/u.test(c)) return 1;
  if (/[ .,:;'!|ijl]/.test(c)) return 0.3;
  if (/[frt()[\]"/-]/.test(c)) return 0.4;
  if (/[mwMW@%]/.test(c)) return 0.92;
  return /\p{Lu}/u.test(c) ? 0.72 : 0.6;
}

function lines(text: string, width: number, font: number): number {
  const max = width / font;
  let n = 0;
  for (const par of text.split("\n")) {
    n++;
    let used = 0;
    for (const word of par.split(/(?<= )/)) {
      const w = [...word].reduce((s, c) => s + em(c), 0);
      if (used > 0 && used + w > max) {
        n++;
        used = 0;
      }
      // A word longer than the line breaks anywhere.
      for (used += w; used > max; used -= max) n++;
    }
  }
  return n;
}

export type Size = { w: number; h: number };

/** A sticky note: 184 square while the text fits, then wider, then taller. 28 padding, 18 author, 22 the faded last line. */
export function noteSize(text: string, w?: number): Size {
  const tall = (width: number) => Math.ceil(lines(text, width - 32, 16) * 20.8 + 28 + 18 + 22);
  for (const width of w === undefined ? [184, 240, 300] : [w]) {
    const h = tall(width);
    if (h <= width || w !== undefined) return { w: width, h: Math.max(h, 184) };
  }
  return { w: 360, h: Math.max(184, tall(360)) };
}

const TEXT_FONT = { small: 15, medium: 20, large: 28 } as const;

/** Plain text: as wide as its longest line, 480 at most. */
export function textSize(text: string, size: keyof typeof TEXT_FONT = "medium", w?: number): Size {
  const font = TEXT_FONT[size];
  const longest = Math.max(1, ...text.split("\n").map((l) => [...l].reduce((s, c) => s + em(c), 0))) * font;
  const width = w ?? Math.min(480, Math.max(48, Math.ceil(longest + 18)));
  return { w: width, h: Math.max(32, Math.ceil(lines(text, width - 16, font) * font * 1.3 + 12)) };
}

export function shapeSize(text: string, w = 200): Size {
  return { w, h: Math.max(140, Math.ceil(lines(text, w - 32, 16) * 20.8 + 28)) };
}
