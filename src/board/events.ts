// The board asks an item, by its id, to open its own field or thread. Each is a window event whose detail is the id.
import { useEffect } from "react";

/** A frame opens its name field (Enter, More › Rename frame). */
export const RENAME_FRAME = "tastenote:rename-frame";
/** A memo, text, shape or comment starts editing its text (Enter or the menu's "Edit text"). */
export const EDIT_TEXT = "tastenote:edit-text";
/** A comment opens its thread (Enter on the selected comment). */
export const OPEN_THREAD = "tastenote:open-thread";

type Request = typeof RENAME_FRAME | typeof EDIT_TEXT | typeof OPEN_THREAD;

export const askItem = (what: Request, id: string) => window.dispatchEvent(new CustomEvent(what, { detail: id }));

/** Runs `then` when the item `id` is asked for `what`. `then` must be stable. */
export function useItemRequest(what: Request, id: string, then: () => void) {
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent<string>).detail === id) then(); };
    window.addEventListener(what, on);
    return () => window.removeEventListener(what, on);
  }, [what, id, then]);
}
