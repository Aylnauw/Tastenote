let running: Promise<void> | null = null;

/**
 * The Mac is logging out, restarting or shutting down. The app side has told macOS "wait", so
 * this saves what is pending and closes the window like ⌘Q, but never asks: a download that is
 * still running is stopped, because nobody is there to answer.
 */
export function onLogout(deps: { stopDownloads: (() => void) | undefined; close: () => Promise<void> }): Promise<void> {
  if (running) return running;
  running = (async () => {
    try {
      deps.stopDownloads?.();
      await deps.close();
    } catch (e) {
      console.error("could not save before logging out", e);
    } finally {
      running = null;
    }
  })();
  return running;
}
