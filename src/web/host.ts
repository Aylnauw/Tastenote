// What the app asks of the web views (src-tauri/src/web.rs). In a browser there are none; the e2e
// server stands one in (tests/e2e/webFake.ts) by setting `window.__tastenoteWeb`.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { shotOf } from "./sites";

/** A place in the window, in CSS pixels from its top left. */
export type Rect = { x: number; y: number; w: number; h: number };
export type PageState = { url: string; title: string; canBack: boolean; /** How many pages Back can go: following a link adds one, a page rewriting its address does not. */ depth: number; canForward: boolean; loading: boolean; failed: string | null };

export interface WebHost {
  open(url: string, rect: Rect): Promise<void>;
  /** Moves the page; null hides it, so what the app draws there can be seen. */
  place(rect: Rect | null): Promise<void>;
  close(): Promise<void>;
  go(action: "back" | "forward" | "reload"): Promise<void>;
  load(url: string): Promise<void>;
  state(): Promise<PageState | null>;
  /** An address of a picture of the page for the screen; the caller revokes it. */
  still(): Promise<string>;
  /** The panel's picture, as it shows now, for the card `file`. */
  picture(board: string, file: string, url: string): Promise<void>;
  /** Signs out everywhere in the panel and empties its storage. */
  clear(): Promise<void>;
  /** Loads `url` out of sight for the card `file`'s picture; the page's title, or null when it did not load. */
  card(url: string, board: string, file: string): Promise<string | null>;
  /** The page as one PDF among the board's saved pages; resolves to the file's name. */
  pdf(board: string, stem: string, url: string): Promise<string>;
  /** The page's address, title and HTML. */
  html(): Promise<{ url: string; title: string; html: string }>;
  /** Writes the page's text among the board's saved pages; resolves to the file's name. */
  saveText(board: string, stem: string, text: string): Promise<string>;
  /** Opens a saved PDF in Preview. */
  openPdf(board: string, name: string): Promise<void>;
  /** What the panel refused to do, said in words. Returns the way to stop. */
  notices(f: (text: string) => void): () => void;
}

// What opens, moves and closes the view runs in the order it was asked for.
let tail: Promise<unknown> = Promise.resolve();
const inTurn = (command: string, args?: Record<string, unknown>): Promise<void> => {
  const p = tail.then(() => invoke<void>(command, args));
  tail = p.catch(() => {});
  return p;
};

const tauriWeb: WebHost = {
  open: (url, rect) => inTurn("web_open", { url, rect }),
  place: (rect) => inTurn("web_place", { rect }),
  close: () => inTurn("web_close"),
  go: (action) => inTurn("web_go", { action }),
  load: (url) => inTurn("web_load", { url }),
  still: async () => URL.createObjectURL(new Blob([await invoke<ArrayBuffer>("web_still")], { type: "image/png" })),
  state: () => invoke("web_state"),
  picture: (board, file, url) => invoke("web_picture", { board, file, url }),
  clear: () => invoke("web_clear"),
  pdf: (board, stem, url) => invoke("web_pdf", { board, stem, url }),
  openPdf: (board, name) => invoke("web_open_saved", { board, name }),
  html: async () => JSON.parse(await invoke<string>("web_html")) as { url: string; title: string; html: string },
  saveText: (board, stem, text) => invoke("web_save_text", { board, stem, text }),
  card: (url, board, file) => invoke("web_card", { url, board, file, shot: shotOf(url) }),
  notices(f) {
    const stop = listen<string>("web-notice", (e) => f(e.payload));
    return () => void stop.then((s) => s());
  },
};

export function webHost(): WebHost | null {
  if (isTauri()) return tauriWeb;
  return (window as { __tastenoteWeb?: WebHost }).__tastenoteWeb ?? null;
}
