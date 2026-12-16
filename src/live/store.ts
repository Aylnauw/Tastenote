// What the live pages say of themselves, and what is being done with them, for the cards to show.

import { useSyncExternalStore } from "react";
import type { PageState } from "../web/host";
import type { LinkDrag } from "./live";

type State = { pages: Record<string, PageState>; awake: ReadonlySet<string>; link: LinkDrag | null; /** The page that fills the window, by its card. */ full: string | null };
let state: State = { pages: {}, awake: new Set(), link: null, full: null };
const listeners = new Set<() => void>();

export const liveStore = {
  get: () => state,
  set(patch: Partial<State>) {
    state = { ...state, ...patch };
    for (const f of listeners) f();
  },
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};

/** Part of the state. It must be the same value while nothing in it changed. */
export const useLive = <T,>(pick: (s: State) => T): T => useSyncExternalStore(liveStore.subscribe, () => pick(state));
