/**
 * Writes on <html> what the last action was made with: "key", "menu" (a right or control click) or "pointer".
 * What opens from the keyboard or as a context menu is there at once; only what a click opens grows from its button (tokens.css).
 */
export function watchOpenedBy(doc: Document = document): () => void {
  const root = doc.documentElement;
  const set = (by: "key" | "menu" | "pointer") => {
    if (root.dataset.by !== by) root.dataset.by = by;
  };
  const key = () => set("key");
  const pointer = (e: PointerEvent) => set(e.button === 2 || (e.button === 0 && e.ctrlKey) ? "menu" : "pointer");
  doc.addEventListener("keydown", key, true);
  doc.addEventListener("pointerdown", pointer, true);
  return () => {
    doc.removeEventListener("keydown", key, true);
    doc.removeEventListener("pointerdown", pointer, true);
  };
}
