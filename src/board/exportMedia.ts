// Export as… and Show in Finder for a card's file (1.1.5). The formats offered are pure; the panel and the
// writing are the app's (src-tauri/src/export.rs).

import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type { MediaData } from "./types";

export type ExportFormat = { label: string; ext: string };

const extOf = (file: string) => {
  const i = file.lastIndexOf(".");
  return i > 0 ? file.slice(i + 1).toLowerCase() : "";
};
const stemOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
};

/** The formats a card can be exported as: its own first, then the ones it converts to. A link has none. */
export function exportFormats(d: Pick<MediaData, "kind" | "file">): ExportFormat[] {
  const own = extOf(d.file);
  if (d.kind === "Link" || !own) return [];
  const list: ExportFormat[] = [{ label: `Original (.${own})`, ext: own }];
  const more: ExportFormat[] =
    d.kind === "Image" || d.kind === "PSD" || d.kind === "AI"
      ? [{ label: "PNG", ext: "png" }, { label: "JPEG", ext: "jpg" }, { label: "TIFF", ext: "tiff" }]
      : d.kind === "Video"
        ? [{ label: "MP4 (H.264)", ext: "mp4" }, { label: "MOV (H.264)", ext: "mov" }, { label: "GIF", ext: "gif" }, { label: "Sound only, MP3", ext: "mp3" }, { label: "Sound only, WAV", ext: "wav" }]
        : d.kind === "Audio"
          ? [{ label: "MP3", ext: "mp3" }, { label: "M4A (AAC)", ext: "m4a" }, { label: "WAV", ext: "wav" }]
          : [];
  const same = (a: string, b: string) => a === b || (["jpg", "jpeg"].includes(a) && ["jpg", "jpeg"].includes(b)) || (["tif", "tiff"].includes(a) && ["tif", "tiff"].includes(b));
  return [...list, ...more.filter((f) => !same(f.ext, own))];
}

/** The name the save panel starts with. */
export const exportName = (d: Pick<MediaData, "name" | "file">, ext: string) => `${stemOf(d.name || d.file)}.${ext}`;

/** What a failed export says. */
export function exportProblem(e: unknown): string {
  const s = String(e);
  if (s.includes("no-ffmpeg")) return "Converting needs ffmpeg: brew install ffmpeg";
  if (s.includes("missing")) return "The file isn't in the board folder";
  return "Couldn't export the file";
}

/** Picks where, then writes. Resolves with the saved path, or null when cancelled. */
export async function exportCard(board: string, d: Pick<MediaData, "name" | "file">, ext: string): Promise<string | null> {
  const dest = await invoke<string | null>("export_pick", { name: exportName(d, ext) });
  if (!dest) return null;
  await invoke("export_write", { board, file: d.file, dest });
  return dest;
}

export async function showInFinder(board: string, file: string) {
  const root = await invoke<string>("refs_root");
  await revealItemInDir(`${root.replace(/\/$/, "")}/${board}/${file}`);
}
