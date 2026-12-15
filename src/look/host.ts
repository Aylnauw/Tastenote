// Looking at pictures (src-tauri/src/look.rs). In a browser there is none; the e2e server stands it
// in (tests/e2e/lookFake.js) by setting `window.__tastenoteLooks`.

import { invoke, isTauri } from "@tauri-apps/api/core";
import type { LookRun } from "../store/look";

const tauriLook: LookRun = (board, pictures) => invoke("look_run", { board, pictures });

export function lookHost(): LookRun | null {
  if (isTauri()) return tauriLook;
  return (window as { __tastenoteLooks?: LookRun }).__tastenoteLooks ?? null;
}
