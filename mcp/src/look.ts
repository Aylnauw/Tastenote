// Finding by look for Claude: the same rules and the same cache as the app (src/store/look.ts), with
// the helper run from here. The boards' files are only read; the cache is the one thing written.

import fs from "node:fs/promises";
import { dirname, join } from "node:path";
import { boardLooks, byColor, type Look, type LookFs, type LookRun, type Seen, similar, wantedColor } from "../../src/store/look.js";
import { helperPath, run } from "./helpers.js";
import { writeAtomic } from "./lock.js";
import { boardDirs, RefsError } from "./refs.js";
import { nfc } from "../../src/store/text.js";

/** A real file or folder of the board: nothing is read or written through a symlink. */
async function plain(path: string): Promise<boolean> {
  const st = await fs.lstat(path).catch(() => null);
  return !!st && !st.isSymbolicLink();
}

/** The board folders as the shared rules see them. */
function lookFs(dirs: Map<string, string>): LookFs {
  const at = (rel: string) => {
    const [board, ...rest] = rel.split("/");
    const dir = dirs.get(board);
    if (!dir || rest.includes("..")) throw new RefsError(`no board ${JSON.stringify(board)}`);
    return join(dir, ...rest);
  };
  return {
    async list(rel) {
      const dir = at(rel);
      if (!(await plain(dir))) return [];
      const entries = await fs.readdir(dir, { withFileTypes: true });
      // A file removed while this runs is left out, as the app does.
      const listed = await Promise.all(
        entries.filter((e) => e.isFile() || e.isDirectory()).map(async (e) => {
          const st = await fs.lstat(join(dir, e.name)).catch(() => null);
          return st && { name: e.name, isDir: e.isDirectory(), size: st.size, mtimeMs: st.mtimeMs };
        }),
      );
      return listed.filter((e) => e !== null);
    },
    async readText(rel) {
      const path = at(rel);
      return (await plain(path)) ? fs.readFile(path, "utf8") : null;
    },
    async writeText(rel, text) {
      const path = at(rel);
      await fs.mkdir(dirname(path)).catch(() => {});
      if (await plain(dirname(path))) await writeAtomic(path, text);
    },
  };
}

const looker = (dirs: Map<string, string>, signal?: AbortSignal): LookRun => async (board, pictures) => {
  const paths = pictures.map((p) => join(dirs.get(board)!, p));
  const out: (Look | null)[] = paths.map(() => null);
  // Only real files go to the helper.
  const real = (await Promise.all(paths.map(async (path, i) => ((await plain(path)) ? { path, i } : null)))).filter((x) => x !== null);
  if (real.length === 0) return out;
  const code = await run(helperPath("tastenote-look"), real.map((x) => x.path), signal, (line) => {
    let said: { i?: unknown; colors?: Look["colors"]; print?: unknown; rev?: unknown };
    try {
      said = JSON.parse(line);
    } catch {
      return;
    }
    const at = typeof said.i === "number" ? real[said.i] : undefined;
    if (at && typeof said.print === "string" && Array.isArray(said.colors)) out[at.i] = { colors: said.colors, print: said.print, ...(typeof said.rev === "number" ? { rev: said.rev } : {}) };
  });
  if (code !== 0) throw new RefsError("the pictures could not be looked at");
  return out;
};

export type Found = { board: string; file: string; path: string; colors: string[]; distance?: number; share?: number };

/** Cards that carry a color, or look like a card; over all boards, or one. */
export async function findByLook(args: { color?: string; like?: { board: string; file: string }; board?: string; limit?: number }, signal?: AbortSignal): Promise<{ results: Found[]; searched: number }> {
  if (!args.color === !args.like) throw new RefsError("give either color or like");
  const wanted = args.color === undefined ? null : wantedColor(args.color);
  if (args.color !== undefined && !wanted) throw new RefsError(`${JSON.stringify(args.color)} is not a color: use a name such as blue, or #rrggbb`);
  const dirs = new Map((await boardDirs()).map((b) => [b.name, b.dir]));
  for (const name of [args.board, args.like?.board]) if (name !== undefined && !dirs.has(name)) throw new RefsError(`no board ${JSON.stringify(name)}`);
  const searched = args.board === undefined ? [...dirs.keys()] : [args.board];
  const [files, look] = [lookFs(dirs), looker(dirs, signal)];
  const all: Seen[] = [];
  let from: Seen | undefined;
  for (const name of new Set([...searched, ...(args.like ? [args.like.board] : [])])) {
    const here = await boardLooks(files, look, name);
    if (args.like?.board === name) from = here.find((s) => nfc(s.file) === nfc(args.like!.file));
    if (searched.includes(name)) all.push(...here);
  }
  if (args.like && !from) throw new RefsError(`card ${JSON.stringify(args.like.file)} has no picture to look from`);
  const found: (Seen & { share?: number; distance?: number })[] = wanted ? byColor(wanted, all) : similar(from!, all);
  const results = found.slice(0, args.limit ?? 20).map((s) => ({
    board: s.board,
    file: s.file,
    path: join(dirs.get(s.board)!, s.picture),
    colors: s.look.colors.map(([hex]) => hex),
    ...(s.share === undefined ? {} : { share: Math.round(s.share * 100) / 100 }),
    ...(s.distance === undefined ? {} : { distance: Math.round(s.distance * 100) / 100 }),
  }));
  return { results, searched: all.length };
}
