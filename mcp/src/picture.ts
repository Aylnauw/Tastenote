import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Pin } from "../../src/store/pins.js";
import { helperPath } from "./helpers.js";

const run = promisify(execFile);

/** `spot`: where the pinned spot is in a crop, 0..1 from its top left. */
export type PinPicture = { what: "picture" | "frame" | "crop"; jpeg: Buffer; spot?: { x: number; y: number } };

/**
 * The pictures of one pin of `src` (an image, or for a pin with a time the video itself), through
 * macOS: a spot on an image: its crop; on a video: the frame and the crop; the whole card: the
 * picture or frame. Empty when the file cannot be read. `src` must already be validated.
 */
export async function pinPictures(src: string, pin: Pin): Promise<PinPicture[]> {
  const dir = await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-pin-"));
  try {
    const time = pin.t === undefined ? [] : ["--time", String(pin.t)];
    const one = async (what: PinPicture["what"], extra: string[] = []): Promise<PinPicture | null> => {
      const out = join(dir, `${what}.jpg`);
      try {
        const { stdout } = await run(helperPath("tastenote-frame"), [src, out, ...time, ...extra], { timeout: 10_000 });
        const at = (JSON.parse(stdout) as { spot?: [number, number] }).spot;
        return { what, jpeg: await fs.readFile(out), ...(at ? { spot: { x: at[0], y: at[1] } } : {}) };
      } catch {
        return null;
      }
    };
    const whole = pin.t === undefined ? "picture" : "frame";
    const wanted = pin.x === undefined || pin.y === undefined ? [one(whole)] : [...(pin.t === undefined ? [] : [one("frame")]), one("crop", ["--crop", String(pin.x), String(pin.y)])];
    return (await Promise.all(wanted)).filter((p): p is PinPicture => p !== null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
