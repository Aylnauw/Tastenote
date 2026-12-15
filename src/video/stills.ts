// Saving the frame on screen (src-tauri/src/stills.rs). In a browser there is no way; the e2e server
// stands it in (tests/e2e/speechFake.js) by setting `window.__tastenoteStills`.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { createContext } from "react";
import type { Imported } from "../store/fs";

export interface StillHost {
  /** Saves the frame at `time` of `file` as `name`, or the next free name. Rejects with a code. */
  save(job: string, board: string, file: string, time: number, name: string): Promise<Imported>;
}

const tauriStills: StillHost = {
  save: (job, board, file, time, name) => invoke("still_save", { job, board, file, time, name }),
};

export function stillHost(): StillHost | null {
  if (isTauri()) return tauriStills;
  return (window as { __tastenoteStills?: StillHost }).__tastenoteStills ?? null;
}

/** Why a frame could not be saved, in the app's words. */
export function stillWords(code: string): string {
  if (code === "missing") return "The file is missing.";
  if (code === "tools") return "This file type needs ffmpeg. Install it with: brew install ffmpeg";
  if (code === "unreadable") return "The frame could not be read from this video.";
  return "Couldn't save the frame.";
}

/** How much of Save frame fits beside the frame counter on a video card `w` wide (`badge`: its widest text). */
export function saveFrameFit(w: number, badge: string | null): "full" | "icon" | null {
  const counter = badge === null ? 0 : 31 + badge.length * 6.9;
  const room = w - 8 - counter - 6 - 8;
  return room >= 98 ? "full" : room >= 24 ? "icon" : null;
}

/** The card's Save frame; null where frames cannot be saved. */
export const StillContext = createContext<((id: string) => void) | null>(null);
