import { invoke, isTauri } from "@tauri-apps/api/core";
import type { MediaData } from "../board/types";
import { today } from "./rules";

/** One item in the iCloud inbox; `id` is the media file name, or the md name for a link. */
export type InboxEntry = {
  id: string;
  name: string;
  kind: MediaData["kind"];
  md: string | null;
  /** Relative to References: `.inbox-thumbs/<id>.png`. */
  thumb: string | null;
  mtimeMs: number;
};

/** What `takeInbox` moved into the board folder. */
export type Taken = { file: string; md: string | null; size: number };

/** Inbox items, oldest first; [] outside Tauri. */
export async function listInbox(): Promise<InboxEntry[]> {
  if (!isTauri()) return [];
  return invoke<InboxEntry[]>("inbox_list");
}

/** Moves an inbox item (and its md) into `board`; nothing is overwritten. */
export async function takeInbox(board: string, id: string): Promise<Taken> {
  return invoke<Taken>("inbox_take", { board, id, today: today() });
}

/** Moves an Inbox item (and its md) to the Trash (1.1.5). */
export async function trashInbox(item: { from: "icloud" | "board"; file: string }, board: string): Promise<void> {
  return invoke("inbox_trash", { from: item.from, board, id: item.file });
}

/** Shows an Inbox item in Finder, or with no item the iCloud Inbox folder. */
export async function revealInbox(board: string, item?: { from: "icloud" | "board"; file: string }): Promise<void> {
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  const path = await invoke<string>("inbox_path", { from: item?.from ?? "icloud", board, id: item?.file ?? null });
  await revealItemInDir(path);
}
