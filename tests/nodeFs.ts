import { randomBytes } from "node:crypto";
import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findGit, hasOtherRepo, initRepo, openRepo, withRepoLock } from "../mcp/src/git";
import { swapText } from "../mcp/src/lock";
import type { AppState, BoardFs, Entry } from "../src/store/fs";

// Test-only BoardFs on the real disk (node:fs). Kept out of src/ because tsconfig has no node types.

const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));

const isMissing = (e: unknown) => (e as { code?: string }).code === "ENOENT";

/** Same-folder temp name: a dot file ending in .tmp, so loaders skip it. */
const tmpFor = (abs: string) => join(dirname(abs), `.${basename(abs)}.${randomBytes(4).toString("hex")}.tmp`);

/** `root` is the references root; app state lives next to it in `<root>/../state.json`. */
export function nodeFs(root: string): BoardFs {
  const abs = (rel: string) => join(root, rel);
  const statePath = join(root, "..", "state.json");

  const atomic = async (target: string, fill: (tmp: string) => Promise<void>) => {
    await mkdir(dirname(target), { recursive: true });
    const tmp = tmpFor(target);
    await fill(tmp);
    await rename(tmp, target);
  };

  return {
    async list(rel) {
      let names;
      try {
        names = await readdir(abs(rel), { withFileTypes: true });
      } catch (e) {
        if (isMissing(e)) return [];
        throw e;
      }
      return Promise.all(
        names.map(async (d): Promise<Entry> => {
          const s = await stat(join(abs(rel), d.name));
          return { name: d.name, isDir: s.isDirectory(), mtimeMs: s.mtimeMs, size: s.isDirectory() ? 0 : s.size };
        }),
      );
    },
    async readText(rel) {
      try {
        return await readFile(abs(rel), "utf8");
      } catch (e) {
        if (isMissing(e)) return null;
        throw e;
      }
    },
    writeText: (rel, text) => atomic(abs(rel), (tmp) => writeFile(tmp, text, "utf8")),
    swapText: (rel, expected, next) => swapText(abs(rel), expected, next),
    // The demo images (public/demo) are not in the public repository; a fresh clone gets a stand-in file per image.
    copyUrl: (url, rel) =>
      atomic(abs(rel), (tmp) =>
        copyFile(join(PUBLIC, url), tmp).catch((e) => {
          if (!isMissing(e)) throw e;
          return writeFile(tmp, `stand-in for ${url}\n`);
        }),
      ),
    async makePreview() {
      return false;
    },
    async psdSize(board, file) {
      // Same header read as Rust psd_size: "8BPS", then height and width as u32 BE from byte 14.
      const h = await readFile(abs(`${board}/${file}`)).catch(() => null);
      if (!h || h.length < 22 || h.toString("latin1", 0, 4) !== "8BPS") return null;
      const [w, ht] = [h.readUInt32BE(18), h.readUInt32BE(14)];
      return w > 0 && ht > 0 ? [w, ht] : null;
    },
    async importFile() {
      throw new Error("not in tests");
    },
    async importBytes() {
      throw new Error("not in tests");
    },
    async savePastedImage() {
      throw new Error("not in tests");
    },
    async readRange(rel, offset, length) {
      const h = await open(abs(rel), "r");
      try {
        const buf = new Uint8Array(length);
        const { bytesRead } = await h.read(buf, 0, length, offset);
        return buf.slice(0, bytesRead);
      } finally {
        await h.close();
      }
    },
    async rename(from, to) {
      await mkdir(dirname(abs(to)), { recursive: true });
      await rename(abs(from), abs(to));
    },
    async renameBoard(from, to) {
      const sameFolder = from.toLowerCase() === to.toLowerCase();
      if (!sameFolder && (await stat(abs(to)).then(() => true, () => false))) throw new Error(`already exists: ${to}`);
      await rename(abs(from), abs(to));
    },
    async trashBoard(name) {
      // Tests never touch the real Trash: the folder moves to a stand-in next to the root (callers pass a temp root).
      const to = join(root, "..", ".test-trash", `${randomBytes(4).toString("hex")}`, name);
      await mkdir(dirname(to), { recursive: true });
      await rename(abs(name), to);
      return to;
    },
    async untrashBoard(from, name) {
      if (await stat(abs(name)).then(() => true, () => false)) throw new Error(`already exists: ${name}`);
      if (!(await stat(from).then(() => true, () => false))) throw new Error("that board is no longer in the Trash");
      await rename(from, abs(name));
    },
    fileUrl: (rel) => pathToFileURL(abs(rel)).href,
    watch: () => () => {},
    async readState() {
      try {
        return JSON.parse(await readFile(statePath, "utf8")) as AppState;
      } catch {
        return {};
      }
    },
    writeState: (s) => atomic(statePath, (tmp) => writeFile(tmp, JSON.stringify(s), "utf8")),
    async history() {
      const repo = await openRepo(root);
      return {
        state: repo ? "on" : !(await findGit()) ? "nogit" : (await hasOtherRepo(root)) ? "other" : "off",
        start: async () => void (await initRepo(root)),
        repo,
        locked: (f) => withRepoLock(root, async () => f((await openRepo(root))!)),
      };
    },
  };
}
