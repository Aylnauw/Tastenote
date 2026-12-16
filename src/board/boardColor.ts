// The color a board lies on: `color` in its board.json, one of the list below. A board without one has the app's own.

import { useCallback, useEffect, useRef, useState } from "react";
import { boardText } from "../store/boards";
import type { BoardFs } from "../store/fs";
import { parseBoard } from "../store/merge";
import { nfc } from "../store/text";

/** The board's own color (--canvas). */
export const CANVAS = "#1A1A1A";
export const BOARD_COLORS = [
  { name: "Charcoal", color: CANVAS },
  { name: "Navy", color: "#17202E" },
  { name: "Forest", color: "#18241D" },
  { name: "Plum", color: "#261C2B" },
  { name: "Cocoa", color: "#2A211B" },
  { name: "Paper", color: "#F2EFE8" },
  { name: "Sky", color: "#DCE7F2" },
  { name: "Sage", color: "#DDE8DC" },
  { name: "Blush", color: "#F3DFDA" },
] as const;

const FILE = "board.json";

/** The color in a board.json's text; the app's own when it names none, or one that is not "#rrggbb". */
export function colorIn(text: string | null): string {
  const c = text === null ? null : parseBoard(text)?.color;
  return typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toUpperCase() : CANVAS;
}

/** The text with `color` in it and everything else as it was; null when it cannot be read. */
export function withColor(text: string, color: string): string | null {
  const board = parseBoard(text);
  if (!board) return null;
  const { color: _was, ...rest } = board;
  return boardText((color === CANVAS ? rest : { ...rest, color }) as typeof board);
}

/** Dark words and lines go on it. */
export function isLight(color: string): boolean {
  const n = parseInt(color.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.55;
}

/** Writes it beside whatever others write meanwhile. */
export async function saveColor(fs: Pick<BoardFs, "readText" | "swapText">, board: string, color: string): Promise<boolean> {
  let text = await fs.readText(`${board}/${FILE}`);
  for (let i = 0; i < 5 && text !== null; i++) {
    const next = withColor(text, color);
    if (next === null) return false;
    const r = await fs.swapText(`${board}/${FILE}`, text, next);
    if (r.ok) return true;
    text = r.current;
  }
  return false;
}

/** The open board's color, kept as its file has it. */
export function useBoardColor(fs: BoardFs | null, board: string, failed: (text: string) => void): [string, (color: string) => void] {
  const [color, setColor] = useState<string>(CANVAS);
  const saving = useRef(0);
  const fail = useRef(failed);
  fail.current = failed;
  useEffect(() => {
    if (!fs) return;
    let live = true;
    const read = () => void fs.readText(`${board}/${FILE}`).then((t) => live && saving.current === 0 && setColor(colorIn(t)), () => {});
    read();
    const stop = fs.watch((b) => nfc(b) === nfc(board) && read());
    return () => {
      live = false;
      stop();
    };
  }, [fs, board]);
  const pick = useCallback((next: string) => {
    if (!fs) return;
    const was = color;
    setColor(next);
    saving.current += 1;
    void saveColor(fs, board, next).catch(() => false).then((ok) => {
      saving.current -= 1;
      if (ok) return;
      setColor(was);
      fail.current("Couldn't save the board color");
    });
  }, [fs, board, color]);
  return [color, pick];
}
