import { createContext, type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Pin, type PinKind } from "../../store/pins";
import { addPin, editPin, removePin } from "../model/pins";
import type { BoardNode } from "../types";

/** The pin whose card is open: an existing one, or a new one being written (`pin` null). */
export type OpenPin = { node: string; pin: string | null; kind: PinKind; text: string; x?: number; y?: number; t?: number };
export type PinSpot = Pick<Pin, "x" | "y" | "t">;

export type PinUi = {
  open: OpenPin | null;
  /** A new pin at `spot` of the card (no spot: the whole card). What was open is saved first. */
  start(node: string, spot: PinSpot): void;
  show(node: string, pin: string): void;
  /** Saves what is written and closes. A new pin without words is dropped. */
  commit(): void;
  cancel(): void;
  type(text: string): void;
  setKind(kind: PinKind): void;
  remove(node: string, pin: string): void;
  move(node: string, pin: string, x: number, y: number): void;
};

const noop = () => {};
export const PinContext = createContext<PinUi>({ open: null, start: noop, show: noop, commit: noop, cancel: noop, type: noop, setKind: noop, remove: noop, move: noop });

const pinsOf = (nodes: BoardNode[], node: string): Pin[] => {
  const n = nodes.find((x) => x.id === node);
  return n?.type === "media" ? (n.data.pins ?? []) : [];
};

export function usePins(nodes: BoardNode[], setNodes: Dispatch<SetStateAction<BoardNode[]>>): PinUi {
  const [open, setState] = useState<OpenPin | null>(null);
  // Handlers run between renders (a click right after a pointerdown saved), so they read the latest.
  const cur = useRef<OpenPin | null>(null);
  const latest = useRef(nodes);
  latest.current = nodes;
  const set = useCallback((next: OpenPin | null) => {
    cur.current = next;
    setState(next);
  }, []);
  const apply = useCallback((f: (ns: BoardNode[]) => BoardNode[]) => {
    latest.current = f(latest.current);
    setNodes(f);
  }, [setNodes]);

  const commit = useCallback(() => {
    const o = cur.current;
    if (!o) return;
    set(null);
    if (o.pin !== null) {
      apply((ns) => editPin(ns, o.node, o.pin!, { text: o.text }));
      return;
    }
    const { node, pin: _new, ...pin } = o;
    // Made once, outside the updater: an updater may run twice and would give the pin two ids.
    const made = addPin(latest.current, node, pin).nodes;
    if (made === latest.current) return;
    const added = pinsOf(made, node).slice(-1)[0];
    apply((ns) => {
      const at = ns.find((n) => n.id === node);
      if (at?.type !== "media") return ns;
      const file = at.data.file;
      return ns.map((n) => (n.type === "media" && n.data.file === file && !n.data.copying ? { ...n, data: { ...n.data, pins: [...(n.data.pins ?? []), added] } } : n));
    });
  }, [apply, set]);

  const start = useCallback((node: string, spot: PinSpot) => {
    commit();
    set({ node, pin: null, kind: "steal", text: "", ...spot });
  }, [commit, set]);

  const show = useCallback((node: string, pin: string) => {
    if (cur.current?.node === node && cur.current.pin === pin) return;
    commit();
    const p = pinsOf(latest.current, node).find((x) => x.id === pin);
    if (p) set({ node, pin, kind: p.kind, text: p.text, ...(p.x !== undefined ? { x: p.x, y: p.y } : {}), ...(p.t !== undefined ? { t: p.t } : {}) });
  }, [commit, set]);

  const cancel = useCallback(() => set(null), [set]);
  const type = useCallback((text: string) => { if (cur.current) set({ ...cur.current, text }); }, [set]);
  const setKind = useCallback((kind: PinKind) => {
    const o = cur.current;
    if (!o) return;
    set({ ...o, kind });
    if (o.pin !== null) apply((ns) => editPin(ns, o.node, o.pin!, { kind }));
  }, [apply, set]);
  const remove = useCallback((node: string, pin: string) => {
    if (cur.current?.pin === pin) set(null);
    apply((ns) => removePin(ns, node, pin));
  }, [apply, set]);
  const move = useCallback((node: string, pin: string, x: number, y: number) => {
    if (cur.current?.pin === pin) set({ ...cur.current, x, y });
    apply((ns) => editPin(ns, node, pin, { x, y }));
  }, [apply, set]);

  // A card or pin that went (deleted, undone, removed on disk) takes its open card with it.
  useEffect(() => {
    const o = cur.current;
    if (!o) return;
    if (!nodes.some((n) => n.id === o.node) || (o.pin !== null && !pinsOf(nodes, o.node).some((p) => p.id === o.pin))) set(null);
  }, [nodes, set]);

  return useMemo(() => ({ open, start, show, commit, cancel, type, setKind, remove, move }), [open, start, show, commit, cancel, type, setKind, remove, move]);
}
