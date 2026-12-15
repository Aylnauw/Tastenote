import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { kindOf } from "../../src/ingest/rules.js";
import type { MediaData } from "../../src/board/types.js";
import { RefsError } from "./refs.js";
import { fold as nameKey } from "../../src/store/text.js";

// Copying a file of the user's into a board folder. The original is only ever read.

const run = promisify(execFile);
const MAX_BYTES = 2 * 1024 ** 3;
/** A card's shape when its picture cannot be measured, as in the app (src/ingest/place.ts). */
export const DEFAULT_AR = 3 / 4;

/** A name free in the folder, its md included: "name.ext", "name 2.ext"… the app's rule (src-tauri/src/ingest.rs). */
export function freeName(wanted: string, taken: Set<string>): string {
  const clean = wanted.replace(/^\.+/, "");
  const dot = clean.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
  for (let i = 1; ; i++) {
    const name = i === 1 ? clean : `${stem} ${i}${ext}`;
    if (!taken.has(nameKey(name)) && !taken.has(nameKey(`${name}.md`))) return name;
  }
}
export const takenNames = async (dir: string) => new Set((await fs.readdir(dir)).map(nameKey));
export const take = (taken: Set<string>, name: string) => taken.add(nameKey(name));

export type Source = { real: string; name: string; kind: MediaData["kind"] };

/** Checks a file Claude wants to add. `where` names the item in an error. */
export async function checkSource(path: string, where: string): Promise<Source> {
  const no = (why: string) => new RefsError(`${where}: ${why}`);
  if (!isAbsolute(path) || path.includes("\0")) throw no("path must be absolute");
  const name = basename(path);
  if (!kindOf(name)) throw no("Tastenote takes video, sound, images, PSD and AI files");
  let real: string;
  try {
    real = await fs.realpath(path);
  } catch {
    throw no(`no file at ${path}`);
  }
  // A link's own name must not pass off another kind of file as a picture.
  const kind = kindOf(basename(real));
  if (!kind) throw no("Tastenote takes video, sound, images, PSD and AI files");
  const st = await fs.stat(real);
  if (!st.isFile()) throw no(`${path} is not a file`);
  if (st.size > MAX_BYTES) throw no("the file is over 2 GB");
  return { real, name: kindOf(name) === kind ? name : basename(real), kind };
}

/** Copies to a hidden temp name in `dir` (a clone on the same disk) and returns its path. */
export async function copyHidden(from: string, dir: string): Promise<string> {
  const tmp = join(dir, `.claude-${Date.now()}-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await fs.copyFile(from, tmp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    return tmp;
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

const OLD_COPY_MS = 3600_000;
/** Removes hidden copies whose call never ended (the server was killed, the board renamed under it). The time is in the name: a clone keeps the original's date. */
export async function sweepCopies(dir: string): Promise<void> {
  for (const f of await fs.readdir(dir)) {
    const m = /^\.claude-(\d+)-[0-9a-f]+\.tmp$/.exec(f);
    if (m && Date.now() - Number(m[1]) > OLD_COPY_MS) await fs.rm(join(dir, f), { force: true }).catch(() => {});
  }
}

/** EXIF orientation of a JPEG (1 when it has none): 5 to 8 are shown turned on their side. */
export function jpegOrientation(b: Buffer): number {
  if (b.length < 4 || b.readUInt16BE(0) !== 0xffd8) return 1;
  for (let i = 2; i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda; ) {
    const len = b.readUInt16BE(i + 2);
    const t = i + 10;
    if (b[i + 1] === 0xe1 && b.toString("latin1", i + 4, i + 8) === "Exif" && t + 8 <= b.length) {
      const le = b.toString("latin1", t, t + 2) === "II";
      const u16 = (p: number) => (p + 2 > b.length ? 0 : le ? b.readUInt16LE(p) : b.readUInt16BE(p));
      const ifd = t + (le ? b.readUInt32LE(t + 4) : b.readUInt32BE(t + 4));
      for (let k = 0, n = u16(ifd); k < n; k++) if (u16(ifd + 2 + k * 12) === 0x0112) return u16(ifd + 10 + k * 12) || 1;
      return 1;
    }
    i += 2 + len;
  }
  return 1;
}

async function turned(path: string): Promise<boolean> {
  const f = await fs.open(path, "r");
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(128 * 1024), 0, 128 * 1024, 0);
    return jpegOrientation(buffer.subarray(0, bytesRead)) >= 5;
  } finally {
    await f.close();
  }
}

/** Height over width of each picture, by path, read in one go with macOS `sips`. One it cannot read is left out. */
export async function aspects(paths: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (paths.length === 0) return out;
  // sips exits with an error when one of many files fails, and still prints the others.
  const text: string = await run("sips", ["-g", "pixelWidth", "-g", "pixelHeight", ...paths], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }).then(
    (r) => r.stdout,
    (e: { stdout?: string }) => e.stdout ?? "",
  );
  const known = new Set(paths);
  let cur = "";
  let w = 0;
  for (const line of text.split("\n")) {
    const m = /^\s+pixel(Width|Height): (\d+)$/.exec(line);
    if (!m) {
      if (known.has(line)) cur = line;
    } else if (m[1] === "Width") w = Number(m[2]);
    else if (w > 0 && Number(m[2]) > 0) out.set(cur, Number(m[2]) / w);
  }
  await Promise.all([...out].map(async ([p, ar]) => { if (await turned(p).catch(() => false)) out.set(p, 1 / ar); }));
  return out;
}
