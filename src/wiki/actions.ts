import { today } from "../ingest/rules";
import { boardText } from "../store/boards";
import type { BoardFs } from "../store/fs";
import { isObj, parseBoard } from "../store/merge";
import { linkMention } from "../store/mentions";
import { pagesWith, renameRefBoard } from "../store/refLinks";
import { merge3 } from "../store/textMerge";
import { accessOf, pageName, type Wiki } from "../store/wiki";
import { cleanName, cutIndexLine, editMessage, folderOf, indexLine, moveIndexLine, nameProblem, newPage, planRename, renameLinks, type RenamePlan } from "../store/wikiEdit";
import { type PageChange, undoIndex, undoText } from "../store/wikiChanges";
import type { WikiFs } from "../store/wikiFs";
import { nfc } from "../store/text";

const TRIES = 20;

/** The app's own last changes to pages outside their editor, so that an open page does not take them for another program's. */
const OWN: { path: string; before: string; after: string }[] = [];
const own = (path: string, before: string, after: string) => {
  if (before !== after) OWN.push({ path, before, after });
  if (OWN.length > 50) OWN.shift();
};

/** Whether the app itself, and nothing else, led page `path` from `was` to `now`. */
export function ownChange(path: string, was: string, now: string): boolean {
  let text = now;
  for (let i = OWN.length - 1; i >= 0; i--) {
    if (OWN[i].path !== path || OWN[i].after !== text) continue;
    text = OWN[i].before;
    if (text === was) return true;
  }
  return false;
}

/** Changes one page as it is on disk now; another program's write in between only means once more. */
export async function editPage(fs: Pick<WikiFs, "read" | "swap">, path: string, f: (text: string) => string): Promise<Edited> {
  for (let i = 0; i < TRIES; i++) {
    const now = await fs.read(path);
    if (now === null) throw new Error(`no page at ${path}`);
    const after = f(now);
    if ((await fs.swap(path, now, after)).ok) {
      own(path, now, after);
      return { before: now, after };
    }
  }
  throw new Error(`${path} keeps changing on disk`);
}

/** What an edit did to a page. */
type Edited = { before: string; after: string };
/** Takes an edit back, for `editPage`: what was written on the page since stays. */
export const takeBack = ({ before, after }: Edited) => (now: string): string => (now === after ? before : merge3(after, now, before).text);

/** Commits what the app wrote to the wiki; `message` is made from the pages when there is none. */
export async function commitPages(fs: Pick<WikiFs, "pending" | "commit">, message?: string): Promise<void> {
  const pages = await fs.pending();
  if (pages.length > 0) await fs.commit(message ?? editMessage(pages));
}

/** The folders pages can go in: those wiki/ has now. */
export const foldersOf = (wiki: Wiki): string[] =>
  [...new Set([...wiki.pages.keys()].filter((p) => p.startsWith("wiki/")).flatMap((p) => p.split("/").slice(1, -1).join("/") || []))].sort();

type Done<T> = ({ ok: true } & T) | { ok: false; error: string };

/** The page's line in _index.md. */
export const registerPage = (fs: WikiFs, folder: string, name: string, about: string) => editPage(fs, "_index.md", (t) => indexLine(t, folder, name, about));

/** A new page with the wiki's header, and its line in _index.md. */
export async function createPage(fs: WikiFs, wiki: Wiki, folder: string, raw: string, first: { sources?: string; body?: string } = {}): Promise<Done<{ path: string; note?: string }>> {
  const problem = nameProblem(raw, wiki);
  if (problem) return { ok: false, error: problem };
  const name = cleanName(raw);
  const path = `wiki/${folder}/${name}.md`;
  if (accessOf(path) !== "edit") return { ok: false, error: "Pages can't go in that folder." };
  if (!(await fs.swap(path, null, newPage(name, today(), first))).ok) return { ok: false, error: "There is already a page with this name." };
  try {
    await registerPage(fs, folder, name, "");
  } catch (e) {
    console.error("the new page has no line in _index.md", e);
    return { ok: true, path, note: "The page was made, but its line in the index wasn't." };
  }
  return { ok: true, path };
}

const cardOf = (n: unknown, page: string): n is { data: { page: string } } => isObj(n) && n.type === "page" && isObj(n.data) && n.data.page === page;

/** Each board that shows `page`, with how many cards of it. */
export async function cardsOf(boards: BoardFs, page: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const d of await boards.list("")) {
    if (!d.isDir || d.name.startsWith(".")) continue;
    const board = parseBoard((await boards.readText(`${d.name}/board.json`)) ?? "");
    const n = board?.nodes.filter((x) => cardOf(x, page)).length ?? 0;
    if (n > 0) out.set(d.name, n);
  }
  return out;
}

async function moveCards(boards: BoardFs, board: string, from: string, to: string): Promise<void> {
  const file = `${board}/board.json`;
  for (let i = 0; i < TRIES; i++) {
    const text = await boards.readText(file);
    const now = parseBoard(text ?? "");
    if (!now) throw new Error(`could not read ${file}`);
    const nodes = now.nodes.map((n) => (cardOf(n, from) ? { ...n, data: { ...n.data, page: to } } : n));
    if ((await boards.swapText(file, text, boardText({ ...now, nodes }))).ok) return;
  }
  throw new Error(`${file} keeps changing on disk`);
}

/** What a rename did, for taking it back. `edits`: each page it changed, by its name after the rename. */
export type Renamed = { plan: RenamePlan; failed: string[]; edits: (Edited & { path: string })[]; boards: string[] };

/** Renames a page, or moves it to `folder`, and points every link and card at its new place. `failed`: files that still hold the old one. */
export async function renamePage(fs: WikiFs, boards: BoardFs, wiki: Wiki, path: string, raw: string, folder?: string): Promise<Done<Renamed>> {
  const problem = nameProblem(raw, wiki, path);
  if (problem) return { ok: false, error: problem };
  const plan = planRename(wiki, path, raw, folder);
  if (accessOf(plan.to) !== "edit") return { ok: false, error: "Pages can't go in that folder." };
  if (plan.to === path) return { ok: true, plan, failed: [], edits: [], boards: [] };
  const cards = await cardsOf(boards, path);
  await fs.rename(path, plan.to);
  const failed: string[] = [];
  const edits: Renamed["edits"] = [];
  // With two pages of one name, links mean the other one and stay.
  const linked = wiki.resolve(plan.oldName) === path;
  const each = async (what: string, f: () => Promise<void>) => {
    try {
      await f();
    } catch (e) {
      console.error(`could not update ${what}`, e);
      failed.push(what);
    }
  };
  const title = `# ${plan.oldName}`;
  // The page itself comes along for its title, when that is the old name.
  for (const page of new Set([...plan.pages, path])) {
    await each(page, async () => {
      const at = page === path ? plan.to : page;
      const did = await editPage(fs, at, (t) => {
        const out = linked ? renameLinks(t, plan.oldName, plan.newName) : t;
        return page === path && new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\r?(\\n|$)`).test(nfc(out)) ? `# ${plan.newName}${out.slice(/\r?(\n|$)/.exec(out)!.index)}` : out;
      });
      if (did.before !== did.after) edits.push({ path: at, ...did });
    });
  }
  const [was, now] = [folderOf(path), folderOf(plan.to)];
  if (was !== now) {
    await each("_index.md", async () => {
      const did = await editPage(fs, "_index.md", (t) => moveIndexLine(t, plan.newName, was, now));
      if (did.before !== did.after) edits.push({ path: "_index.md", ...did });
    });
  }
  for (const board of cards.keys()) await each(board, () => moveCards(boards, board, path, plan.to));
  return { ok: true, plan, failed, edits, boards: [...cards.keys()] };
}

/** Points every page's references to board `from` at its new name. Returns the pages it could not change. */
export async function moveRefs(fs: WikiFs, wiki: Wiki, from: string, to: string): Promise<{ changed: number; failed: string[] }> {
  const failed: string[] = [];
  let changed = 0;
  for (const path of pagesWith(wiki.pages.values(), from)) {
    if (accessOf(path) !== "edit") continue;
    try {
      const did = await editPage(fs, path, (t) => renameRefBoard(t, from, to));
      if (did.before !== did.after) changed++;
    } catch (e) {
      console.error(`could not point ${path} at the board's new name`, e);
      failed.push(path);
    }
  }
  return { changed, failed };
}

/** Takes a rename back: each page gets the text it had, what was written since stays. Returns the files it could not change. */
export async function undoRename(fs: WikiFs, boards: BoardFs, { plan, edits, boards: names }: Renamed): Promise<string[]> {
  // First the name: if that is taken by now, nothing else has changed.
  await fs.rename(plan.to, plan.from);
  const failed: string[] = [];
  const each = async (what: string, f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (e) {
      console.error(`could not take the rename back in ${what}`, e);
      failed.push(what);
    }
  };
  // The last edit first: a page changed twice gets its first text back.
  for (const { path, before, after } of [...edits].reverse()) {
    const at = path === plan.to ? plan.from : path;
    await each(at, () => editPage(fs, at, takeBack({ before, after })));
  }
  for (const board of names) await each(board, () => moveCards(boards, board, plan.to, plan.from));
  return failed;
}

/** What a delete did, for taking it back. */
export type Deleted = { path: string; text: string; index: Edited | null };

/** Moves a page to the Trash, if it still reads as `seen`, and takes its line out of _index.md. Links to it and cards of it stay, and say so. */
export async function deletePage(fs: WikiFs, path: string, seen?: string): Promise<Deleted> {
  const text = await fs.read(path);
  if (text === null) throw new Error("The page is no longer in the wiki.");
  if (seen !== undefined && text !== seen) throw new Error("The page has just changed on disk. Look at it again first.");
  await fs.trash(path, text);
  try {
    const did = await editPage(fs, "_index.md", (t) => cutIndexLine(t, pageName(path), folderOf(path)));
    return { path, text, index: did.before === did.after ? null : did };
  } catch (e) {
    console.error("the deleted page keeps its line in _index.md", e);
    return { path, text, index: null };
  }
}

/** Puts a deleted page back with the text it had, and its line in _index.md. */
export async function undoDelete(fs: WikiFs, { path, text, index }: Deleted): Promise<void> {
  if (!(await fs.swap(path, null, text)).ok) throw new Error("There is another page with this name now.");
  if (index) await editPage(fs, "_index.md", takeBack(index));
}

/** Takes back one of Claude's changes to a page, as undo_change does (mcp/src/wiki.ts). */
export async function undoPage(fs: WikiFs, rec: PageChange): Promise<"undone" | "gone" | "kept" | "nothing"> {
  for (let i = 0; i < TRIES; i++) {
    const now = await fs.read(rec.path);
    const { next, kept } = undoText(rec, now);
    if (next === now) return kept ? "kept" : "nothing";
    if (next === null) {
      await fs.unmake(rec.id);
      if (rec.index) await editPage(fs, "_index.md", (t) => undoIndex(rec.index!, t, pageName(rec.path)));
      return "gone";
    }
    if ((await fs.swap(rec.path, now, next)).ok) return kept ? "kept" : "undone";
  }
  throw new Error(`${rec.path} keeps changing on disk`);
}

/** Makes the first place in page `at` that names `page` a link to it. Returns the way back, or null when nothing changed. */
export async function linkFrom(fs: WikiFs, at: string, page: { name: string; title: string }): Promise<(() => Promise<void>) | null> {
  const did = await editPage(fs, at, (t) => linkMention(t, page.name, page.title));
  if (did.before === did.after) return null;
  return async () => void (await editPage(fs, at, takeBack(did)));
}
