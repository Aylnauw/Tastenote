import { type MutableRefObject, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ConfirmDialog } from "./board/ConfirmDialog";
import { mediaQueue } from "./media/store";
import { saveForClose } from "./store/closing";
import { onLogout } from "./store/logout";

/** How long closing the window waits for the last save before it gives up and stays open. */
const CLOSE_WAIT_MS = 3000;
/** How long it then waits for the history; what is missed goes in with the next commit. */
const HISTORY_WAIT_MS = 2000;

/** A card file as the user knows it: the picture's name, without the ".md" beside it. */
const shown = (md: string) => md.replace(/\.md$/, "");

type Opts = {
  /** Puts everything typed on disk. */
  save(): Promise<void>;
  /** Puts what is on disk into the history. */
  commit(): Promise<unknown>;
  /** Set during a save that found a line of the open page changed on both sides. */
  conflictRef: MutableRefObject<boolean>;
};

/**
 * Closing the window (red button, Cmd+W, Cmd+Q via the app menu) waits for the pending save. If it fails or is still
 * running, the window stays open showing "Not saved". Quitting with a download running asks first; saying yes stops it
 * and then saves as ever. Tauri only; the browser has no close hook.
 */
export function useWindowClose(opts: Opts): { saveStuck: boolean; dialogs: React.ReactNode } {
  const now = useRef(opts);
  now.current = opts;
  // Closing gave up on a save that is still running: "Not saved" until it ends.
  const [saveStuck, setSaveStuck] = useState(false);
  const [quitAsk, setQuitAsk] = useState(false);
  // Card files the last save could not read, named in a dialog that offers to close without them.
  const [unread, setUnread] = useState<string[] | null>(null);

  const finish = async () => {
    await Promise.race([now.current.commit(), new Promise((r) => setTimeout(r, HISTORY_WAIT_MS))]);
    await getCurrentWindow().destroy();
  };
  const close = async () => {
    const { save, conflictRef } = now.current;
    conflictRef.current = false;
    const r = await saveForClose(save, CLOSE_WAIT_MS);
    if (r.ok) {
      // A line changed on both sides came up in this last save: shown first, and closing again closes.
      if (!conflictRef.current) await finish();
      return;
    }
    // A card file that cannot be read can never be saved: the rest is on disk, so the user may leave it out.
    if (r.unread) return setUnread(r.unread);
    setSaveStuck(true);
    // A failed save shows "Not saved" by itself; a slow one clears this once it ends.
    const done = () => setSaveStuck(false);
    save().then(done, done);
  };
  const closeNow = useRef(close);
  closeNow.current = close;

  useEffect(() => {
    if (!isTauri()) return;
    const listening = [
      getCurrentWindow().onCloseRequested(async (e) => {
        e.preventDefault();
        if (mediaQueue()?.busy()) return setQuitAsk(true);
        await closeNow.current();
      }),
      // The Mac is logging out: the app side waits for this save before letting it go on.
      listen("logout-save", () => void onLogout({ stopDownloads: () => mediaQueue()?.cancelAll(), close: () => closeNow.current() })),
    ];
    return () => {
      for (const l of listening) void l.then((stop) => stop());
    };
  }, []);

  const one = unread?.length === 1;
  const dialogs = (
    <>
      {quitAsk && (
        <ConfirmDialog
          title="A download is still running"
          body="Quitting stops it. Nothing half downloaded is kept."
          confirmLabel="Quit"
          onCancel={() => setQuitAsk(false)}
          onConfirm={async () => {
            mediaQueue()?.cancelAll();
            setQuitAsk(false);
            await close();
            return null;
          }}
        />
      )}
      {unread && (
        <ConfirmDialog
          title={one ? `Changes to ${shown(unread[0])} can't be saved` : `Changes to ${unread.length} cards can't be saved`}
          body={`Tastenote could not read ${one ? "this card's file" : "these cards' files"} (${unread.join(", ")}), so what you changed on ${one ? "it" : "them"} (pins, notes, likes) will be lost if you close now. Everything else is saved. Cancel keeps the window open.`}
          confirmLabel="Close without saving it"
          onCancel={() => setUnread(null)}
          onConfirm={async () => {
            await finish();
            return null;
          }}
        />
      )}
    </>
  );
  return { saveStuck, dialogs };
}
