// The find-by-look panel's place, kept outside the board so that it stays while results lead from
// one board to another.

import type { Wanted } from "../store/look";

export type LookView = {
  /** The card looked from. */
  source: { board: string; file: string; name: string };
  /** A color asked for; null: what looks like the source. */
  color: Wanted | null;
  scope: "all" | "board";
};
type State = {
  view: LookView | null;
  /** A card to show once its board is open. */
  go: { board: string; file: string } | null;
  /** The card a press in the panel led to: selecting it does not turn the panel to look from it. */
  led: string | null;
};

let state: State = { view: null, go: null, led: null };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  for (const f of listeners) f();
};

export const lookStore = {
  get: () => state,
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
  open: (source: LookView["source"]) => set({ view: { source, color: null, scope: state.view?.scope ?? "all" } }),
  change: (patch: Partial<LookView>) => state.view && set({ view: { ...state.view, ...patch } }),
  close: () => set({ view: null, go: null, led: null }),
  /** The panel gives its place to something else; a card on its way to being shown still is. */
  giveWay: () => state.view && set({ view: null }),
  goTo: (go: State["go"]) => set(go ? { go, led: cardKey(go) } : { go }),
  clearLed: () => set({ led: null }),
};

export const cardKey = (c: { board: string; file: string }) => `${c.board}\n${c.file}`;

/**
 * A card was selected while the panel is open. "keep": the panel stays as it is (no card with a
 * picture, or the one it looks from, or one a press in the panel led to); otherwise the panel
 * looks from the new card, so its list never belongs to the card before.
 */
export function onSelected(view: LookView | null, led: string | null, card: { board: string; file: string } | null): "keep" | "led" | "turn" {
  if (!view || !card) return "keep";
  if (cardKey(card) === cardKey(view.source)) return "keep";
  return cardKey(card) === led ? "led" : "turn";
}
