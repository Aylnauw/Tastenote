// What the board reads from and does to the page itself: its nodes' elements, focus, motion.

const NODE = ".react-flow__node";
const EDGE = ".react-flow__edge";

export const nodeElement = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`${NODE}[data-id="${CSS.escape(id)}"]`);

export const focusNode = (id: string) => nodeElement(id)?.focus({ preventScroll: true });

/** Focuses an element on the next frame, once what closes now is gone. */
export const focusSoon = (el: HTMLElement | null) => requestAnimationFrame(() => el?.focus({ preventScroll: true }));

/** Calls `attempt` on the next frame, and once a frame after that until it returns true, `max` times at most: React Flow keeps a new node hidden until it is measured, and a hidden node cannot take focus. */
export function onFrames(attempt: () => boolean, max = 20) {
  let tries = 0;
  const go = () => {
    if (!attempt() && ++tries < max) requestAnimationFrame(go);
  };
  requestAnimationFrame(go);
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A duration in ms for moving the board; none under reduced motion. */
export const motion = (ms: number) => (reducedMotion() ? 0 : ms);

/** A ring in the accent color goes out from what was looked for, once, so the eye finds it where the board stops. */
export function blink(el: HTMLElement | null) {
  const at = reducedMotion() ? "0 0 0 4px" : "0 0 0 16px";
  (el?.querySelector<HTMLElement>(".thumb, .audio") ?? el?.firstElementChild)?.animate(
    [
      { boxShadow: "0 0 0 0 var(--blue)", offset: 0.3 },
      { boxShadow: "0 0 0 3px var(--blue)", offset: 0.45 },
      { boxShadow: `${at} transparent`, offset: 1 },
    ],
    { duration: 700, easing: "ease-out" },
  );
}

/** Nothing in particular has the keyboard focus. */
export const focusIsFree = () => !document.activeElement || document.activeElement === document.body;

/** Id of the card that has keyboard focus, if any. */
export function focusedNodeId(): string | null {
  const el = document.activeElement;
  return el instanceof HTMLElement && el.classList.contains("react-flow__node") ? el.dataset.id ?? null : null;
}

/** Focuses the (first) selected card, else the selected arrow; false when none is on screen. */
export function focusSelectedNode(): boolean {
  const el = document.querySelector<HTMLElement>(`${NODE}.selected`) ?? document.querySelector<HTMLElement>(`${EDGE}.selected`);
  if (!el) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

/** A row of the layers list that stands for an item on the board (not a board or the Inbox row). */
export function isLayerRow(t: Element): boolean {
  const id = t.closest<HTMLElement>("aside.left [data-row]")?.dataset.row;
  if (!id || t.closest(".pop-menu, input, textarea")) return false;
  return !!document.querySelector(`${NODE}[data-id="${CSS.escape(id)}"], ${EDGE}[data-id="${CSS.escape(id)}"]`);
}

/** Whether a key event belongs to the board: a card, an arrow, the canvas, a layer row (Figma) or nothing in particular. */
export function onBoardTarget(t: EventTarget | null): boolean {
  if (!(t instanceof Element) || t === document.body) return true;
  if (t.matches(`main.canvas, ${NODE}, ${EDGE}, .react-flow__pane, .react-flow, .react-flow__nodesselection-rect`)) return true;
  return isLayerRow(t);
}

/** Whether the point of a pointer event is over the page that stands beside the board. */
export const overDockedPage = (e: MouseEvent | TouchEvent | React.MouseEvent): boolean =>
  // Most boards have no page beside them, and a hit test of a full board takes about 10 ms.
  document.getElementsByClassName("pvd").length > 0 && "clientX" in e && document.elementsFromPoint(e.clientX, e.clientY).some((el) => el.closest(".pvd"));
