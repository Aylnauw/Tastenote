/**
 * Focuses a field with the caret at its end, as soon as it can take it: React Flow focuses the
 * clicked node after a mount, and keeps a new node hidden until it is measured (a hidden field
 * refuses focus; WebKit measures later than Chromium). Returns the way to give up.
 */
export function focusSoon(get: () => HTMLTextAreaElement | null): () => void {
  let tries = 0;
  let timer: ReturnType<typeof setTimeout>;
  const go = () => {
    const el = get();
    el?.focus({ preventScroll: true });
    if (el && document.activeElement === el) el.setSelectionRange(el.value.length, el.value.length);
    else if (++tries < 40) timer = setTimeout(go, 16);
  };
  timer = setTimeout(go, 0);
  return () => clearTimeout(timer);
}
