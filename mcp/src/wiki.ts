import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { dirname, join } from "node:path";
import { isChangeId } from "../../src/store/changes.js";
import { keepEndings } from "../../src/store/textMerge.js";
import type { Who } from "../../src/store/history.js";
import { pagesWith, refsIn } from "../../src/store/refLinks.js";
import { accessOf, buildWiki, nameKey, type Page, pageName, searchPages, type Wiki } from "../../src/store/wiki.js";
import { KEEP_PAGE_CHANGES, newestPageChange, type PageChange, parsePageChange, undoIndex, undoText } from "../../src/store/wikiChanges.js";
import { cleanName, editMessage, headingFor, indexLine, lineFor, nameProblem, newPage } from "../../src/store/wikiEdit.js";
import { readOpt, writeAtomic } from "./lock.js";
import { boardCards, rootDir } from "./refs.js";
import { listPages, openedWiki, OWN, pagePath, readPage, swapLocked, WikiError, withWikiLock } from "./wikiFiles.js";
import { commit, mine, pending, wrote } from "./wikiGit.js";
import { today } from "../../src/ingest/rules.js";
import { nfc } from "../../src/store/text.js";

// Claude's side of the wiki: it reads the pages the app shows, makes new ones and replaces exact
// passages. Nothing here renames or deletes a page, or writes outside wiki/ but for the new page's
// one line in _index.md. One call is one change, recorded outside the wiki so it can be undone.

const INDEX = "_index.md";
const TRIES = 20;

async function opened(): Promise<{ refs: string; root: string }> {
  const refs = rootDir();
  const root = await openedWiki(refs);
  if (!root) throw new WikiError("the wiki is not open in Tastenote yet; the user opens it there with one button");
  return { refs, root };
}
async function load(): Promise<{ refs: string; root: string; wiki: Wiki; mtimes: Map<string, number> }> {
  const at = await opened();
  const { pages } = await listPages(at.root).catch((e: { code?: string }) => {
    throw new WikiError(e.code === "ENOENT" ? `there is no folder at ${at.root}` : `the wiki cannot be read: ${e.code ?? "error"}`);
  });
  return { ...at, wiki: buildWiki(pages), mtimes: new Map(pages.map((p) => [p.path, p.mtimeMs])) };
}

/** A page by its path or the name links use. */
function find(wiki: Wiki, page: string): Page {
  const path = wiki.at(page) ?? wiki.resolve(page.replace(/^\[\[|\]\]$/g, "").replace(/\.md$/, ""));
  const found = path === null ? undefined : wiki.pages.get(path);
  if (!found) throw new WikiError(`there is no page "${page}"; list_pages and search_pages show what there is`);
  return found;
}

const isOther = (path: string) => path.startsWith("sources/") || path.startsWith("history/");

// ---------- reading ----------

export async function listAll(includeSources = false) {
  const { wiki, mtimes } = await load();
  return [...wiki.pages.values()]
    .filter((p) => includeSources || !isOther(p.path))
    .map((p) => ({ page: p.path, name: p.name, title: p.title, summary: p.summary, updated: new Date(mtimes.get(p.path)!).toISOString(), ...(p.access === "read" ? { readOnly: true } : {}) }));
}

export async function getPage(page: string) {
  const { wiki } = await load();
  const p = find(wiki, page);
  const links = [...new Set(p.links.flatMap((t) => wiki.resolve(t) ?? []))];
  return { page: p.path, name: p.name, ...(p.access === "read" ? { readOnly: true } : {}), text: p.text, links, missingLinks: [...new Set(wiki.broken(p.path))], linkedFrom: wiki.backlinks(p.path), references: await referencesOf(p.text) };
}

/** The cards a page shows, with what the user pinned on each, and the boards it leads to. */
async function referencesOf(text: string) {
  const boards = new Map<string, ReturnType<typeof boardCards>>();
  const seen = new Set<string>();
  const out: { board: string; file?: string; missing?: true; pins?: { kind: string; text: string }[] }[] = [];
  for (const r of refsIn(text)) {
    const key = `${r.board}/${r.file ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!boards.has(r.board)) boards.set(r.board, boardCards(r.board));
    const cards = await boards.get(r.board)!.catch(() => null);
    const card = r.file === null ? undefined : cards?.find((c) => nfc(c.file) === r.file);
    const gone = cards === null || (r.file !== null && !card);
    out.push({ board: r.board, ...(r.file !== null ? { file: card?.file ?? r.file } : {}), ...(gone ? { missing: true as const } : {}), ...(card?.pins?.length ? { pins: card.pins.map((p) => ({ kind: p.kind, text: p.text })) } : {}) });
  }
  return out;
}

/** The pages that show a card; null while no wiki is open or it cannot be read. */
export async function pagesShowing(board: string, file: string): Promise<string[] | null> {
  try {
    return pagesWith((await load()).wiki.pages.values(), board, file);
  } catch {
    return null;
  }
}

export async function searchAll(query: string, includeSources = false) {
  const { wiki } = await load();
  return searchPages(wiki, query, Infinity)
    .filter((h) => includeSources || !isOther(h.path))
    .slice(0, 30)
    .map(({ path, title, line }) => ({ page: path, title, line }));
}

// ---------- records ----------

const changesDir = (refs: string) => join(refs, OWN, "changes");

export async function records(refs: string): Promise<PageChange[]> {
  const dir = changesDir(refs);
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json") && isChangeId(n.slice(0, -5)));
  const all = await Promise.all(
    names.map(async (n) => {
      try {
        const r = parsePageChange(JSON.parse((await readOpt(join(dir, n))) ?? ""));
        return r?.id === n.slice(0, -5) ? r : null;
      } catch {
        return null;
      }
    }),
  );
  return all.filter((r) => r !== null).sort(newestPageChange);
}

function stamp(last: PageChange | undefined): { id: string; at: string } {
  // Records are ordered by time, so two in one millisecond still keep their order.
  const now = new Date(Math.max(Date.now(), last ? Date.parse(last.at) + 1 : 0));
  const p = (n: number) => String(n).padStart(2, "0");
  return { id: `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}-${randomBytes(3).toString("hex")}`, at: now.toISOString() };
}

/** Writes the record first, then runs `write`; a write that fails takes the record away again. */
async function recorded(refs: string, make: (id: { id: string; at: string }) => PageChange, write: () => Promise<void>): Promise<PageChange> {
  const had = await records(refs);
  const rec = make(stamp(had[0]));
  const file = join(changesDir(refs), `${rec.id}.json`);
  await fs.mkdir(changesDir(refs), { recursive: true });
  await writeAtomic(file, `${JSON.stringify(rec)}\n`);
  try {
    await write();
  } catch (e) {
    await fs.rm(file, { force: true });
    throw e;
  }
  for (const r of had.slice(KEEP_PAGE_CHANGES - 1)) await fs.rm(join(changesDir(refs), `${r.id}.json`), { force: true }).catch(() => {});
  return rec;
}

const moved = (path: string) => new WikiError(`${path} changed while this was being written; nothing was changed, try again`);

/** Changes _index.md as it is now, under the lock already held. Returns both texts. */
async function changeIndex(refs: string, root: string, f: (text: string) => string): Promise<{ before: string; after: string }> {
  for (let i = 0; i < TRIES; i++) {
    const before = await readPage(root, INDEX);
    if (before === null) throw new WikiError("the wiki has no _index.md");
    const after = f(before);
    if ((await swapLocked(refs, root, INDEX, before, after)).ok) return { before, after };
  }
  throw moved(INDEX);
}

// ---------- history ----------

/** Commits what Tastenote wrote so far. The history never fails a write. */
async function keep(refs: string, root: string, message: string, who: Who): Promise<void> {
  await commit(join(refs, OWN), root, message, who, (rel) => readPage(root, rel)).catch((e: unknown) => console.error("history: not recorded:", e instanceof Error ? e.message : e));
}
/** What the user wrote in the app and is not committed yet goes in first, as theirs. */
async function keepUsers(refs: string, root: string): Promise<void> {
  const pages = Object.keys(await pending(join(refs, OWN)));
  if (pages.length > 0) await keep(refs, root, editMessage(pages), "user");
}

// ---------- writing ----------

/** `folder` as the disk spells it: "Projects" is the "projects" that is there, not a second one beside it. */
async function realFolder(root: string, folder: string): Promise<string> {
  let at = join(root, "wiki");
  const out: string[] = [];
  for (const part of folder.split("/")) {
    const real = (await fs.readdir(at).catch(() => [] as string[])).find((e) => nameKey(e) === nameKey(part)) ?? nfc(part);
    out.push(real);
    at = join(at, real);
  }
  return out.join("/");
}

/** The listed path of a page to put on a board. */
export async function boardPage(page: string): Promise<string> {
  return find((await load()).wiki, page).path;
}

export type NewPage = { folder: string; name: string; title?: string; summary: string; sources?: string; body?: string };

export async function createPage(p: NewPage, message?: string): Promise<{ change: string; page: string }> {
  const { refs, root } = await opened();
  return withWikiLock(refs, async () => {
    await keepUsers(refs, root);
    const { wiki } = await load();
    const name = cleanName(p.name);
    const problem = nameProblem(p.name, wiki);
    if (problem) throw new WikiError(`"${p.name}": ${problem}`);
    // The folder comes from outside too: ".." and hidden names are refused here and in swapLocked.
    if (p.folder === "" || accessOf(`wiki/${p.folder}/${name}.md`) !== "edit" || /[`\n\r]/.test(p.folder)) throw new WikiError(`"${p.folder}" is not a folder of wiki/`);
    const folder = await realFolder(root, p.folder);
    const path = `wiki/${folder}/${name}.md`;
    const one = (s: string) => s.replace(/\s+/g, " ").trim();
    const summary = one(p.summary);
    const text = newPage(one(p.title ?? name), today(), { summary, sources: one(p.sources ?? ""), body: p.body ?? "" });
    const index = await readPage(root, INDEX);
    if (index === null) throw new WikiError("the wiki has no _index.md");
    const after = indexLine(index, folder, name, summary);
    const heading = index.includes(`\`wiki/${folder}/\``) ? undefined : headingFor(folder);
    const rec = await recorded(
      refs,
      (id) => ({ version: 1, ...id, path, before: null, after: text, index: { before: index, after, line: lineFor(name, summary), ...(heading ? { heading } : {}) } }),
      async () => {
        if (!(await swapLocked(refs, root, path, null, text)).ok) throw new WikiError(`there is already a page at ${path}`);
        if ((await swapLocked(refs, root, INDEX, index, after)).ok) return;
        // Both or neither: a page nobody finds in the index is worse than trying again.
        await fs.rm(await pagePath(root, path), { force: true });
        await wrote(join(refs, OWN), path, false, null);
        throw moved(INDEX);
      },
    );
    await keep(refs, root, message ?? `Add ${name}`, "claude");
    return { change: rec.id, page: path };
  });
}

export async function editPage(page: string, old: string, next: string, message?: string): Promise<{ change: string | null; page: string }> {
  const { refs, root } = await opened();
  return withWikiLock(refs, async () => {
    await keepUsers(refs, root);
    const { wiki } = await load();
    const p = find(wiki, page);
    if (p.access === "read") throw new WikiError(`${p.path} is read-only`);
    if (!p.path.startsWith("wiki/")) throw new WikiError(`${p.path} is the user's index; create_page adds a new page's line to it`);
    const plain = (s: string) => s.replace(/\r\n?/g, "\n");
    const [text, was] = [plain(p.text), plain(old)];
    const at = text.indexOf(was);
    if (at < 0) throw new WikiError("`old` is not on the page as written; read it again with get_page and copy the passage exactly");
    if (text.indexOf(was, at + 1) >= 0) throw new WikiError("`old` is there more than once; give a longer passage that is there once");
    const after = keepEndings(p.text, text.slice(0, at) + plain(next) + text.slice(at + was.length));
    if (after === p.text) return { change: null, page: p.path };
    const rec = await recorded(
      refs,
      (id) => ({ version: 1, ...id, path: p.path, before: p.text, after }),
      async () => {
        if (!(await swapLocked(refs, root, p.path, p.text, after)).ok) throw moved(p.path);
      },
    );
    await keep(refs, root, message ?? `Edit ${p.name}`, "claude");
    return { change: rec.id, page: p.path };
  });
}

/** Takes back one of Claude's page changes; null when `change` is not one. */
export async function undoPageChange(change: string, message?: string): Promise<{ change: string; page: string; undone: boolean; kept: boolean } | null> {
  const refs = rootDir();
  const root = await openedWiki(refs);
  if (!root) return null;
  const rec = (await records(refs)).find((r) => r.id === change);
  if (!rec) return null;
  return withWikiLock(refs, async () => {
    await keepUsers(refs, root);
    const now = await readPage(root, rec.path);
    const { next, kept } = undoText(rec, now);
    if (next === now) return { change, page: rec.path, undone: false, kept };
    if (next === null) await unmake(refs, root, rec);
    else if (!(await swapLocked(refs, root, rec.path, now, next)).ok) throw moved(rec.path);
    await keep(refs, root, message ?? `Undo: ${rec.before === null ? "add" : "edit"} ${pageName(rec.path)}`, "claude");
    return { change, page: rec.path, undone: true, kept };
  });
}

/**
 * Takes back a page Claude made and nobody touched: a copy stays in `.wiki/undone/`, then the page
 * and its line in the index go. Called with the lock held. Not a tool of its own: only undo gets here.
 */
export async function unmake(refs: string, root: string, rec: PageChange): Promise<void> {
  const path = await pagePath(root, rec.path);
  const kept = join(refs, OWN, "undone", rec.id);
  await fs.mkdir(kept, { recursive: true });
  await fs.writeFile(join(kept, rec.path.slice(rec.path.lastIndexOf("/") + 1)), rec.after);
  // Out of sight first, then looked at: what somebody wrote meanwhile goes back where it was.
  const isMine = await mine(join(refs, OWN), root, rec.path, rec.after);
  const aside = join(dirname(path), `.page-${process.pid}-${randomBytes(4).toString("hex")}.tmp`);
  await fs.rename(path, aside);
  if (rec.before !== null || (await fs.readFile(aside, "utf8")) !== rec.after) {
    await fs.link(aside, path).catch(() => fs.copyFile(aside, `${path.slice(0, -3)} (kept).md`));
    await fs.unlink(aside);
    throw moved(rec.path);
  }
  await fs.unlink(aside);
  await wrote(join(refs, OWN), rec.path, isMine, null);
  if (rec.index) await changeIndex(refs, root, (t) => undoIndex(rec.index!, t, pageName(rec.path)));
}

