import { useCallback, useEffect } from "react";

type Versions = { open: boolean; setOpen(open: boolean): void; viewing: object | null; back(): void };

/** Closing a history menu (the board's or a page's). Esc closes it and goes back to now, unless one of `over` is open on top of it. */
export function useHistoryClose({ open, setOpen, viewing, back }: Versions, over: string) {
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) document.querySelector<HTMLElement>(".history-btn")?.focus();
  }, [setOpen]);
  const on = open || viewing !== null;
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(over)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      back();
      close(true);
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [on, over, back, close]);
  return close;
}
