import type { MediaData } from "../board/types";
import { buildBoard, type Scan, scanBoard } from "../store/boards";
import type { BoardFs } from "../store/fs";
import { nfc } from "../store/text";

// What the cards that pages show look like now, read from their boards. A board is read when a page
// first asks for one of its cards, and again when its folder changes. Reading only.

/** "wait": being read. "noBoard", "noCard": gone, or never there. */
export type RefLook = { state: "wait" } | { state: "noBoard" } | { state: "noCard" } | { state: "ok"; card: MediaData };
export type RefChoice = { board: string; card: MediaData };

type ReadBoard = { look: Map<string, MediaData> | null | undefined; scan?: Scan; reading: Promise<void> | null; again: boolean };

const WAIT_MS = 250;

export class RefLooks {
  private boards = new Map<string, ReadBoard>();
  private listeners = new Set<() => void>();
  private stopWatch: () => void;
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private fs: Pick<BoardFs, "list" | "readText" | "fileUrl" | "watch">) {
    this.stopWatch = fs.watch((board) => {
      const key = nfc(board);
      if (!this.boards.has(key)) return;
      clearTimeout(this.timers.get(key));
      this.timers.set(key, setTimeout(() => void this.read(key), WAIT_MS));
    });
  }

  stop() {
    this.stopWatch();
    for (const t of this.timers.values()) clearTimeout(t);
    this.listeners.clear();
  }

  /** Calls `f` whenever a look may have changed. Returns the way to stop. */
  on(f: () => void): () => void {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  }

  look(board: string, file: string): RefLook {
    const key = nfc(board);
    const b = this.boards.get(key);
    if (!b) {
      void this.read(key);
      return { state: "wait" };
    }
    if (b.look === undefined) return { state: "wait" };
    if (b.look === null) return { state: "noBoard" };
    const card = b.look.get(nfc(file));
    return card ? { state: "ok", card } : { state: "noCard" };
  }

  /** Every card of every board, for picking one. */
  async all(): Promise<RefChoice[]> {
    const names = (await this.fs.list("")).filter((e) => e.isDir && !e.name.startsWith(".")).map((e) => e.name);
    await Promise.all(names.map((n) => (this.boards.get(nfc(n))?.look ? null : this.read(nfc(n)))));
    return names.flatMap((board) => [...(this.boards.get(nfc(board))?.look?.values() ?? [])].map((card) => ({ board, card })));
  }

  /** The cards of the boards read so far; reads nothing. */
  known(): RefChoice[] {
    return [...this.boards].flatMap(([board, b]) => [...(b.look?.values() ?? [])].map((card) => ({ board, card })));
  }

  /** Reads a board; asked again while it is being read, it goes once more and both wait for the end. */
  private read(key: string): Promise<void> {
    const b = this.boards.get(key) ?? { look: undefined, reading: null, again: false };
    this.boards.set(key, b);
    if (b.reading) {
      b.again = true;
      return b.reading;
    }
    b.reading = this.readNow(key, b);
    return b.reading;
  }

  private async readNow(key: string, b: ReadBoard): Promise<void> {
    try {
      do {
        b.again = false;
        // The folder by its own spelling: names on a page are composed, a folder's may not be.
        const name = (await this.fs.list("")).find((e) => e.isDir && !e.name.startsWith(".") && nfc(e.name) === key)?.name;
        if (name === undefined) {
          b.look = null;
          continue;
        }
        const json = await this.fs.readText(`${name}/board.json`);
        b.scan = await scanBoard(this.fs as BoardFs, name, b.scan);
        const { nodes } = buildBoard(this.fs as BoardFs, name, json, b.scan);
        b.look = new Map(nodes.flatMap((n) => (n.type === "media" ? [[nfc(n.data.file), n.data] as const] : [])));
      } while (b.again);
    } catch (e) {
      console.error(`could not read board ${key} for the page`, e);
      // What was known stays on screen; with nothing known the card cannot be shown.
      b.look ??= null;
    } finally {
      b.reading = null;
    }
    for (const f of [...this.listeners]) f();
  }
}
