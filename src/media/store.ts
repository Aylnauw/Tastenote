// The app's one line of downloads and who takes what arrives: the open board when it is the job's,
// else that board's files.

import type { BoardFs } from "../store/fs";
import { type Delivered, mediaHost } from "./host";
import { createQueue, type Job, type Queue } from "./queue";
import { addToClosedBoard, resultMd } from "./result";

type Receiver = (job: Job, got: Delivered) => void;

let queue: Queue | null = null;
let files: BoardFs | null = null;
let say: (text: string) => void = () => {};
/** The board on screen, by name. */
const open = new Map<string, Receiver>();

export const setMediaFs = (fs: BoardFs | null) => void (files = fs);
/** How something is told to the user when no board takes it. */
export const setMediaNotice = (f: (text: string) => void) => void (say = f);

export function openBoardTakes(board: string, take: Receiver): () => void {
  open.set(board, take);
  return () => {
    if (open.get(board) === take) open.delete(board);
  };
}

async function arrived(job: Job, got: Delivered) {
  if (got.to === "inbox") return say(`The board is gone. ${got.file} is in the Inbox.`);
  if (got.to === "downloads") return say(`The board is gone. ${got.file} is in Downloads.`);
  const take = open.get(job.board);
  if (take) return take(job, got);
  try {
    if (!files) throw new Error("no board folder");
    await addToClosedBoard(files, job, got);
    say(`Saved ${got.file} to ${job.board}.`);
  } catch (e) {
    // The file is in the board's folder: it shows in that board's Inbox.
    console.error("could not add the card", e);
    say(`Saved ${got.file}. Find it in the Inbox of ${job.board}.`);
  }
}

export function mediaQueue(): Queue | null {
  const host = mediaHost();
  if (!host) return null;
  return (queue ??= createQueue(host, resultMd, arrived));
}
