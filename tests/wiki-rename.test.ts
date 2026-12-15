import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { boardLink, refText } from "../src/store/refLinks";
import { buildWiki } from "../src/store/wiki";
import { cardsOf, createPage, deletePage, editPage, foldersOf, moveRefs, ownChange, renamePage, undoDelete, undoRename } from "../src/wiki/actions";
import { nodeFs } from "./nodeFs";
import { nodeWiki } from "./nodeWiki";

// New page and rename on a real folder: the made-up wiki, or WIKI_COPY=<copy of a real one>.
// Every file of the wiki is compared byte for byte, the ones Tastenote does not show included.

const from = process.env.WIKI_COPY ?? fileURLToPath(new URL("fixtures/wiki", import.meta.url));
let tmp: string;
let refs: string;
let root: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "tastenote-wiki-"));
  [refs, root] = [join(tmp, "refs"), join(tmp, "wiki")];
  await mkdir(join(refs, "B"), { recursive: true });
  await cp(from, root, { recursive: true, filter: (p) => !p.endsWith("/.git") });
  await mkdir(join(root, "rules"), { recursive: true });
  await writeFile(join(root, "rules/r.md"), "[[Type-in-motion]]");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

async function bytes(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const d of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (d.isFile()) out.set(join(d.parentPath, d.name).slice(dir.length + 1), (await readFile(join(d.parentPath, d.name))).toString("base64"));
  }
  return out;
}
const changed = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).sort();
async function open() {
  const fs = nodeWiki(refs, root);
  await fs.open();
  return { fs, wiki: buildWiki((await fs.pages()).pages) };
}

it("renames each page: its links, its cards, and nothing else; renaming back gives the same bytes", async () => {
  const { fs, wiki } = await open();
  const before = await bytes(root);
  const pages = [...wiki.pages.keys()].filter((p) => p.startsWith("wiki/")).slice(0, 12);
  for (const path of pages) {
    const board = { version: 1, nodes: [{ id: "page-1", position: { x: 0, y: 0 }, type: "page", data: { page: path } }, { id: "memo-1", position: { x: 1, y: 1 }, type: "memo", data: { text: path, author: "You" } }], edges: [] };
    const text = `${JSON.stringify(board, null, 2)}\n`;
    await writeFile(join(refs, "B/board.json"), text);
    const r = await renamePage(fs, nodeFs(refs), wiki, path, "새 이름 (1)");
    if (!r.ok) throw new Error(r.error);
    expect(r.failed).toEqual([]);
    const after = await bytes(root);
    expect(changed(before, after)).toEqual([...new Set([...r.plan.pages, path, r.plan.to])].sort());
    expect(await readFile(join(refs, "B/board.json"), "utf8")).toBe(text.replace(JSON.stringify(path), JSON.stringify(r.plan.to)));
    const now = buildWiki((await fs.pages()).pages);
    expect(now.backlinks(r.plan.to).filter((p) => now.pages.get(p)!.access === "edit")).toEqual(r.plan.pages.filter((p) => p !== path).sort());
    const back = await renamePage(fs, nodeFs(refs), now, r.plan.to, wiki.pages.get(path)!.name);
    expect(back.ok).toBe(true);
    expect(changed(before, await bytes(root)), path).toEqual([]);
    expect(await readFile(join(refs, "B/board.json"), "utf8")).toBe(text);
  }
});

it("undoing a rename gives the exact bytes back, links that were there before it included", async () => {
  const { fs } = await open();
  await writeFile(join(root, "wiki/me/links.md"), "[[Later]] [[type-in-motion]] [[TYPE-IN-MOTION|t]]\n");
  const wiki = buildWiki((await fs.pages()).pages);
  const path = [...wiki.pages.keys()].find((p) => p.endsWith("/Type-in-motion.md"));
  if (!path) return; // a copy of another wiki
  const before = await bytes(root);
  const r = await renamePage(fs, nodeFs(refs), wiki, path, "Later");
  if (!r.ok) throw new Error(r.error);
  // Somebody writes on a page the rename changed: that stays.
  expect(await undoRename(fs, nodeFs(refs), r)).toEqual([]);
  expect(changed(before, await bytes(root))).toEqual([]);

  const again = await renamePage(fs, nodeFs(refs), wiki, path, "Later");
  if (!again.ok) throw new Error(again.error);
  await writeFile(join(root, "wiki/me/links.md"), `${await fs.read("wiki/me/links.md")}mine\n`);
  await undoRename(fs, nodeFs(refs), again);
  expect(await fs.read("wiki/me/links.md")).toBe("[[Later]] [[type-in-motion]] [[TYPE-IN-MOTION|t]]\nmine\n");
});

it("refuses a taken name and leaves everything as it was", async () => {
  const { fs, wiki } = await open();
  const before = await bytes(root);
  const [a, b] = [...wiki.pages.keys()].filter((p) => p.startsWith("wiki/"));
  expect(await renamePage(fs, nodeFs(refs), wiki, a, wiki.pages.get(b)!.name.toUpperCase())).toMatchObject({ ok: false });
  expect(changed(before, await bytes(root))).toEqual([]);
});

it("a new page has the wiki's header and one line under its folder's heading", async () => {
  const { fs, wiki } = await open();
  const before = await bytes(root);
  const folder = foldersOf(wiki)[0];
  const r = await createPage(fs, wiki, folder, "새 페이지");
  if (!r.ok) throw new Error(r.error);
  expect(changed(before, await bytes(root))).toEqual(["_index.md", `wiki/${folder}/새 페이지.md`].sort());
  expect(await fs.read(r.path)).toMatch(/^# 새 페이지\n\nSummary: \nSources: \nLast updated: \d{4}-\d\d-\d\d\n$/);
  const was = Buffer.from(before.get("_index.md")!, "base64").toString().split("\n");
  const now = (await fs.read("_index.md"))!.split("\n");
  const at = now.indexOf("- [[새 페이지]]");
  expect([...now.slice(0, at), ...now.slice(at + 1)]).toEqual(was);
  expect(now.slice(0, at).reverse().find((l) => l.startsWith("## "))).toContain(`wiki/${folder}/`);
  expect(await createPage(fs, buildWiki((await fs.pages()).pages), folder, "새 페이지")).toMatchObject({ ok: false });
});

it("counts cards per board", async () => {
  await writeFile(join(refs, "B/board.json"), JSON.stringify({ version: 1, nodes: [{ id: "a", type: "page", data: { page: "wiki/x.md" } }, { id: "b", type: "page", data: { page: "wiki/x.md" } }], edges: [] }));
  expect([...(await cardsOf(nodeFs(refs), "wiki/x.md"))]).toEqual([["B", 2]]);
});

it("moves each page to another folder with its line in the index and its cards; Undo gives the same bytes", async () => {
  const { fs, wiki } = await open();
  const before = await bytes(root);
  const folders = foldersOf(wiki);
  for (const path of [...wiki.pages.keys()].filter((p) => p.startsWith("wiki/")).slice(0, 12)) {
    const text = `${JSON.stringify({ version: 1, nodes: [{ id: "page-1", position: { x: 0, y: 0 }, type: "page", data: { page: path } }], edges: [] }, null, 2)}\n`;
    await writeFile(join(refs, "B/board.json"), text);
    const to = folders.find((f) => !path.startsWith(`wiki/${f}/`))!;
    const name = wiki.pages.get(path)!.name;
    const r = await renamePage(fs, nodeFs(refs), wiki, path, name, to);
    if (!r.ok) throw new Error(r.error);
    expect([r.plan.to, r.failed]).toEqual([`wiki/${to}/${name}.md`, []]);
    const after = await bytes(root);
    // The page's own text and every link stay: links go by name.
    expect(after.get(r.plan.to)).toBe(before.get(path));
    expect(changed(before, after).filter((p) => p !== "_index.md")).toEqual([path, r.plan.to].sort());
    const index = (b: Map<string, string>) => Buffer.from(b.get("_index.md")!, "base64").toString().split("\n").sort();
    expect(index(after)).toEqual(index(before));
    expect(await readFile(join(refs, "B/board.json"), "utf8")).toContain(JSON.stringify(r.plan.to));
    expect(await undoRename(fs, nodeFs(refs), r)).toEqual([]);
    expect(changed(before, await bytes(root)), path).toEqual([]);
    expect(await readFile(join(refs, "B/board.json"), "utf8")).toBe(text);
  }
});

it("deletes each page and its line in the index, nothing else; Undo gives the same bytes", async () => {
  const { fs, wiki } = await open();
  const before = await bytes(root);
  for (const path of [...wiki.pages.keys()].filter((p) => p.startsWith("wiki/")).slice(0, 12)) {
    const was = await deletePage(fs, path);
    expect(changed(before, await bytes(root)).filter((p) => p !== "_index.md")).toEqual([path]);
    await undoDelete(fs, was);
    expect(changed(before, await bytes(root)), path).toEqual([]);
  }
  for (const kept of ["_index.md", "log.md"]) await expect(deletePage(fs, kept)).rejects.toThrow();
  expect(changed(before, await bytes(root))).toEqual([]);
});

it("a page that comes back does not go over a new one, and what was written in the index since stays", async () => {
  const { fs, wiki } = await open();
  const path = [...wiki.pages.keys()].find((p) => p.startsWith("wiki/design-video/Type"))!;
  if (!path) return; // a copy of a real wiki
  const was = await deletePage(fs, path);
  await writeFile(join(root, "_index.md"), `${await readFile(join(root, "_index.md"), "utf8")}- a later line\n`);
  await undoDelete(fs, was);
  const index = await readFile(join(root, "_index.md"), "utf8");
  expect(index).toContain("- [[Type-in-motion]]: what holds up when words move");
  expect(index).toContain("- a later line");
  const again = await deletePage(fs, path);
  await writeFile(join(root, path), "new");
  await expect(undoDelete(fs, again)).rejects.toThrow("another page");
  expect(await readFile(join(root, path), "utf8")).toBe("new");
});

it("a renamed board takes its references along, and back again byte for byte", async () => {
  const name = "wiki/me/Refs.md";
  const text = `# Refs\n\n${refText("B old", "a (1).png")} x\n${boardLink("B old")}\n\`${refText("B old", "a.png")}\`\n${refText("B", "a.png")}`;
  await mkdir(join(root, "wiki/me"), { recursive: true });
  await writeFile(join(root, name), text);
  await writeFile(join(root, "sources/kept.md"), text);
  const before = await bytes(root);
  const { fs, wiki } = await open();
  expect(await moveRefs(fs, wiki, "B old", "새 이름")).toEqual({ changed: 1, failed: [] });
  // Only that page: sources are never written.
  expect(changed(before, await bytes(root))).toEqual([name]);
  expect(await readFile(join(root, name), "utf8")).toBe(`# Refs\n\n${refText("새 이름", "a (1).png")} x\n${boardLink("새 이름")}\n\`${refText("B old", "a.png")}\`\n${refText("B", "a.png")}`);
  await moveRefs(fs, buildWiki((await fs.pages()).pages), "새 이름", "B old");
  expect(changed(before, await bytes(root))).toEqual([]);
});

it("a page another program changed since it was read is not deleted", async () => {
  const { fs, wiki } = await open();
  const path = [...wiki.pages.keys()].find((p) => p.startsWith("wiki/") && wiki.pages.get(p)!.access === "edit")!;
  const seen = (await fs.read(path))!;
  await writeFile(join(root, path), `${seen}a later line\n`);
  await expect(deletePage(fs, path, seen)).rejects.toThrow("just changed");
  expect(await readFile(join(root, path), "utf8")).toBe(`${seen}a later line\n`);
});

it("tells the app's own changes to a page from another program's", async () => {
  const { fs, wiki } = await open();
  const path = [...wiki.pages.keys()].find((p) => p.startsWith("wiki/") && wiki.pages.get(p)!.access === "edit")!;
  const a = (await fs.read(path))!;
  await editPage(fs, path, (t) => `${t}one\n`);
  const { after } = await editPage(fs, path, (t) => `${t}two\n`);
  expect(ownChange(path, a, after)).toBe(true);
  // An old copy written in between: the app's later change stands on it, and it is told of.
  await writeFile(join(root, path), "old copy\n");
  const late = await editPage(fs, path, (t) => `${t}three\n`);
  expect(ownChange(path, after, late.after)).toBe(false);
});
