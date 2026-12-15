/** Panel widths, as --left-w / --right-w in board.css. */
export const LEFT_W = 248;
export const RIGHT_W = 288;
/** The reading panel's width, as .body.reading in speech.css. */
export const READ_W = 400;

/** The web panel's width: the board stays usable beside it at 1280. */
export const webPanelWidth = () => (window.innerWidth >= 1440 ? 640 : 560);

/** A page beside the board: wide enough to read, never most of the window. */
export const dockWidth = () => Math.round(Math.max(400, Math.min(640, window.innerWidth * 0.42)));

/** What the panels cover of the canvas's left and right side, in px, as board.css has it. */
export function coveredSides(canvas: Element): { left: number; right: number } {
  const css = getComputedStyle(canvas);
  return { left: parseFloat(css.getPropertyValue("--pl")) || 0, right: parseFloat(css.getPropertyValue("--pr")) || 0 };
}
