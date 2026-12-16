// How big a text box must be to show pasted words whole: a box keeps its size and cuts off what is below it.

/** Words run to the next line here. */
const MAX_W = 480;
const MIN_W = 48;
// As in board.css (.memo.look-text): 20px letters, 1.3 lines, 6px 8px inside.
const FONT = 20;
const LINE = FONT * 1.3;
const PAD = { x: 16, y: 12 };

/** Without a page to measure in: a Korean, Chinese or Japanese letter as wide as it is tall, any other a bit over half. */
function guess(text: string): { w: number; h: number } {
  const room = MAX_W - PAD.x;
  const widths = text.split("\n").map((l) => [...l].reduce((w, c) => w + (c >= "ᄀ" ? FONT : FONT * 0.56), 0));
  const lines = widths.reduce((n, w) => n + Math.max(1, Math.ceil(w / room)), 0);
  return { w: Math.min(MAX_W, Math.max(MIN_W, Math.ceil(Math.max(...widths)) + PAD.x)), h: Math.ceil(lines * LINE) + PAD.y };
}

export function textBoxSize(text: string): { w: number; h: number } {
  if (typeof document === "undefined") return guess(text);
  const box = document.createElement("div");
  box.className = "memo look-text";
  box.style.cssText = `position:absolute;left:-9999px;visibility:hidden;width:max-content;max-width:${MAX_W}px;height:auto`;
  const p = document.createElement("p");
  p.textContent = text;
  box.append(p);
  (document.querySelector(".win") ?? document.body).append(box);
  const { offsetWidth, offsetHeight } = box;
  box.remove();
  // A pixel over, so rounding never sends the last word to a line of its own.
  return offsetWidth > 0 ? { w: Math.max(MIN_W, offsetWidth + 1), h: offsetHeight + 1 } : guess(text);
}
