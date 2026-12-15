import type { WikiFs } from "./wikiFs";

/** The plain browser has no folder to open; the e2e server takes this module's place (tests/e2e/httpWiki.ts). */
export function memoryWiki(): WikiFs {
  return {
    state: async () => ({ root: null, problem: null }),
    open: async () => ({ root: null, problem: "The wiki opens in the Mac app." }),
    pages: async () => ({ pages: [], skipped: [] }),
    read: async () => null,
    swap: async () => ({ ok: false, current: null }),
    rename: () => Promise.reject(new Error("not in the browser")),
    trash: () => Promise.reject(new Error("not in the browser")),
    keep: async () => {},
    changes: async () => [],
    unmake: () => Promise.reject(new Error("not in the browser")),
    pending: async () => [],
    commit: async () => {},
    history: async () => ({ on: false, left: false, versions: [] }),
    version: () => Promise.reject(new Error("not in the browser")),
    watch: () => () => {},
  };
}
