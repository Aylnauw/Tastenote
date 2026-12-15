import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import cases from "../../tests/wiki-access.json" with { type: "json" };

// Claude's wiki tools through the built server, on a copy of the made-up wiki.

const bundle = fileURLToPath(new URL("../dist/tastenote-mcp.js", import.meta.url));
let tmp: string;
let refs: string;
let root: string;
let client: Client;
type Res = { isError?: boolean; content: { text: string }[] };
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as unknown as Res;
const ok = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(r.content[0].text);
  return JSON.parse(r.content[0].text);
};
const refused = async (name: string, args: Record<string, unknown>) => {
  const r = await call(name, args);
  expect(r.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
  return r.content[0].text;
};
const read = (rel: string) => fs.readFile(join(root, rel), "utf8");
async function bytes(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const d of await fs.readdir(root, { withFileTypes: true, recursive: true })) if (d.isFile()) out[join(d.parentPath, d.name).slice(root.length + 1)] = (await fs.readFile(join(d.parentPath, d.name))).toString("base64");
  return out;
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(join(tmpdir(), "tastenote-mcp-wiki-"));
  [refs, root] = [join(tmp, "refs"), join(tmp, "wiki")];
  await fs.mkdir(join(refs, ".wiki"), { recursive: true });
  await fs.cp(fileURLToPath(new URL("../../tests/fixtures/wiki", import.meta.url)), root, { recursive: true });
  await fs.mkdir(join(root, "rules"));
  await fs.writeFile(join(root, "rules/r.md"), "rule");
  await fs.writeFile(join(refs, ".wiki/root"), `${root}\n`);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, TASTENOTE_ROOT: refs } as Record<string, string> }));
});
afterEach(async () => {
  await client.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

const PAGE = "wiki/design-video/Type-in-motion.md";

describe("reading", () => {
  it("lists and finds pages, and leaves sources and history out unless asked", async () => {
    const pages = await ok("list_pages");
    expect(pages.map((p: { page: string }) => p.page)).toContain(PAGE);
    expect(pages.some((p: { page: string }) => /^(sources|history|rules)\//.test(p.page))).toBe(false);
    expect(pages.find((p: { page: string }) => p.page === "log.md")).toMatchObject({ readOnly: true });
    expect((await ok("list_pages", { include_sources: true })).some((p: { page: string }) => p.page.startsWith("sources/"))).toBe(true);
    expect(await ok("search_pages", { query: "reason to move" })).toEqual([]);
    expect(await ok("search_pages", { query: "reason to move", include_sources: true })).toHaveLength(1);
  });
  it("says what links where", async () => {
    const p = await ok("get_page", { page: "[[lantern-title-sequence]]" });
    expect(p).toMatchObject({ page: "wiki/projects/Lantern-title-sequence.md", missingLinks: ["Ferry-poster"] });
    expect(p.links).toContain(PAGE);
    expect(p.linkedFrom).toContain("_index.md");
  });
  it("says which cards a page shows, with their pins, and which pages show a card", async () => {
    const md = (pin: string) => `---\nkind: "Image"\npins:\n  - {"id":"p-1","kind":"steal","text":"${pin}"}\n---\n`;
    await fs.mkdir(join(refs, "밤 (1)"), { recursive: true });
    await fs.writeFile(join(refs, "밤 (1)/a #1.png"), "x");
    await fs.writeFile(join(refs, "밤 (1)/a #1.png.md"), md("soft edge"));
    await fs.writeFile(join(refs, "밤 (1)/board.json"), JSON.stringify({ version: 1, nodes: [{ id: "m1", type: "media", file: "a #1.png", kind: "Image", position: { x: 0, y: 0 }, tw: 200, ar: 1 }], edges: [] }));
    const card = await ok("get_reference", { board: "밤 (1)", file: "a #1.png" });
    expect(card.pages).toEqual([]);
    expect(card.on_page).toBe("![a #1.png](tastenote://밤%20%281%29/a%20%231.png)");
    await ok("edit_page", { page: PAGE, old: "One overshoot is enough.", new: `One.\n\n${card.on_page} ![x](tastenote://밤%20%281%29/no.png) [B](tastenote://Nowhere)` });
    expect((await ok("get_page", { page: PAGE })).references).toEqual([
      { board: "밤 (1)", file: "a #1.png", pins: [{ kind: "steal", text: "soft edge" }] },
      { board: "밤 (1)", file: "no.png", missing: true },
      { board: "Nowhere", missing: true },
    ]);
    expect((await ok("get_reference", { board: "밤 (1)", file: "a #1.png" })).pages).toEqual([PAGE]);
  });
  it("does not count a board as read because a page shows it: what the user wrote since stays", async () => {
    const put = (text: string) =>
      fs.writeFile(join(refs, "A/board.json"), JSON.stringify({ version: 1, nodes: [{ id: "m", type: "memo", position: { x: 0, y: 0 }, data: { text, author: "me" } }, { id: "c", type: "media", file: "a.png", position: { x: 300, y: 0 }, tw: 200, ar: 1 }], edges: [] }));
    await fs.mkdir(join(refs, "A"));
    await fs.writeFile(join(refs, "A/a.png"), "x");
    await put("first");
    await ok("edit_page", { page: PAGE, old: "One overshoot is enough.", new: "![a](tastenote://A/a.png)" });
    await ok("get_board", { board: "A" });
    await put("the user's newer words");
    expect((await ok("get_page", { page: PAGE })).references).toEqual([{ board: "A", file: "a.png" }]);
    const r = await ok("update_items", { board: "A", items: [{ id: "m", text: "Claude's words" }] });
    expect(r).toMatchObject({ updated: [], change: null, kept: [{ id: "m", field: "text", now: "the user's newer words" }], userChanged: { changed: ["m"] } });
    const now = JSON.parse(await fs.readFile(join(refs, "A/board.json"), "utf8"));
    expect(now.nodes[0].data.text).toBe("the user's newer words");
  });
  it("is closed until the user opens the wiki", async () => {
    await fs.rm(join(refs, ".wiki/root"));
    expect(await refused("list_pages", {})).toMatch(/not open/);
    expect(await refused("create_page", { folder: "me", name: "x", summary: "s" })).toMatch(/not open/);
  });
});

describe("writing", () => {
  it("replaces one passage and undo gives the exact bytes back", async () => {
    const before = await bytes();
    const r = await ok("edit_page", { page: "Type-in-motion", old: "One overshoot is enough.", new: "한 번의 오버슛이면 충분하다." });
    expect((await read(PAGE)).split("\n").filter((l, i) => l !== Buffer.from(before[PAGE], "base64").toString().split("\n")[i])).toEqual(["- 한 번의 오버슛이면 충분하다."]);
    expect(await ok("undo_change", { change: r.change })).toEqual({ change: r.change, page: PAGE, undone: true, kept: false });
    expect(await bytes()).toEqual(before);
  });
  it("keeps CRLF and everything it did not touch", async () => {
    await fs.writeFile(join(root, PAGE), "a\r\nb  \r\n\tc\nd");
    const r = await ok("edit_page", { page: PAGE, old: "a\nb  \n", new: "a\nB\nnew\n" });
    expect(await read(PAGE)).toBe("a\r\nB\r\nnew\r\n\tc\nd");
    await ok("undo_change", { change: r.change });
    expect(await read(PAGE)).toBe("a\r\nb  \r\n\tc\nd");
  });
  it("refuses a passage that is not there, or is there twice", async () => {
    const before = await bytes();
    expect(await refused("edit_page", { page: PAGE, old: "not there", new: "x" })).toMatch(/not on the page/);
    expect(await refused("edit_page", { page: PAGE, old: "- ", new: "x" })).toMatch(/more than once/);
    expect(await bytes()).toEqual(before);
  });
  it("makes a page with the header and its index line; undo takes both back and keeps a copy outside", async () => {
    const before = await bytes();
    const r = await ok("create_page", { folder: "projects", name: "새 일", summary: "what it is", sources: "user, 2026-12-14", body: "## State\n- [[Type-in-motion]]" });
    const text = await read("wiki/projects/새 일.md");
    expect(text).toMatch(/^# 새 일\n\nSummary: what it is\nSources: user, 2026-12-14\nLast updated: \d{4}-\d\d-\d\d\n\n## State\n- \[\[Type-in-motion\]\]\n$/);
    expect(await read("_index.md")).toContain("- [[Field-recorder-companion-app-with-a-very-long-working-title]]: a phone app that labels field recordings\n- [[새 일]]: what it is\n");
    expect(await ok("undo_change", { change: r.change })).toMatchObject({ undone: true, kept: false });
    expect(await bytes()).toEqual(before);
    expect(await fs.readFile(join(refs, ".wiki/undone", r.change, "새 일.md"), "utf8")).toBe(text);
    expect(await ok("undo_change", { change: r.change })).toMatchObject({ undone: false });
  });
  it("undo leaves a page the user has edited, and its line", async () => {
    const r = await ok("create_page", { folder: "projects", name: "kept", summary: "s" });
    await fs.appendFile(join(root, "wiki/projects/kept.md"), "my own words\n");
    expect(await ok("undo_change", { change: r.change })).toMatchObject({ undone: false, kept: true });
    expect(await read("wiki/projects/kept.md")).toContain("my own words");
    expect(await read("_index.md")).toContain("- [[kept]]: s");
  });
  it("undo takes only its own line from an index others changed since", async () => {
    const index = await read("_index.md");
    const r = await ok("create_page", { folder: "new-folder", name: "n", summary: "s" });
    await fs.writeFile(join(root, "_index.md"), (await read("_index.md")).replace("# Index", "# Index of mine"));
    await ok("undo_change", { change: r.change });
    expect(await read("_index.md")).toBe(index.replace("# Index", "# Index of mine"));
  });
  it("undo of an edit leaves the line the user changed since", async () => {
    const r = await ok("edit_page", { page: PAGE, old: "One overshoot is enough.", new: "Two." });
    await fs.writeFile(join(root, PAGE), (await read(PAGE)).replace("Two.", "Two, I think."));
    expect(await ok("undo_change", { change: r.change })).toMatchObject({ undone: false, kept: true });
    expect(await read(PAGE)).toContain("Two, I think.");
  });
});

describe("names as a Mac stores them", () => {
  const [nfc, nfd] = ["wiki/me/한글.md", "wiki/me/한글.md".normalize("NFD")];
  it("a page in the decomposed form is found by its usual path, read, changed and put on a board", async () => {
    await fs.writeFile(join(root, nfd), "# t\n\nold\n");
    expect((await ok("get_page", { page: nfc })).text).toContain("old");
    await ok("edit_page", { page: nfc, old: "old", new: "new" });
    expect(await read(nfd)).toContain("new");
    await ok("create_board", { name: "N" });
    const listed = (await ok("list_pages")).map((p: { page: string }) => p.page).find((p: string) => p.normalize("NFC") === nfc);
    expect((await ok("add_items", { board: "N", items: [{ type: "page", page: nfc }] })).items[0].page).toBe(listed);
    expect(await refused("add_items", { board: "N", items: [{ type: "page", page: "wiki/nope.md" }] })).toMatch(/no page/);
  });
  it("a folder named in another case or form is the folder that is there", async () => {
    const r = await ok("create_page", { folder: "Projects", name: "Two", summary: "s" });
    expect(r.page).toBe("wiki/projects/Two.md");
    const index = await read("_index.md");
    expect(index.match(/## Projects/g)).toHaveLength(1);
    await ok("undo_change", { change: r.change });
    expect(await read("_index.md")).not.toContain("[[Two]]");
  });
});

describe("what Claude cannot do", () => {
  it("has no tool that renames, moves or deletes a page", async () => {
    const { tools } = await client.listTools();
    const page = tools.filter((t) => /page|wiki/.test(t.name)).map((t) => t.name).sort();
    expect(page).toEqual(["create_page", "edit_page", "get_page", "list_pages", "search_pages"]);
  });
  it("write to a read-only or hidden place, by name, path, \"..\" or link", async () => {
    await fs.symlink(join(root, "rules/r.md"), join(root, "wiki/me/linked.md"));
    await fs.mkdir(join(tmp, "outside"));
    await fs.symlink(join(tmp, "outside"), join(root, "wiki/out"));
    const before = await bytes();
    for (const [path, access] of cases as [string, string][]) {
      if (access === "edit" && path !== "_index.md") continue;
      if (path !== "") await refused("edit_page", { page: path, old: "a", new: "b" });
    }
    await refused("edit_page", { page: "log.md", old: "# Log", new: "x" });
    await refused("edit_page", { page: "_index.md", old: "# Index", new: "x" });
    await refused("edit_page", { page: "sources/talks/2026-11-02.md", old: "# Talk notes", new: "x" });
    await refused("edit_page", { page: "wiki/me/linked.md", old: "rule", new: "x" });
    for (const folder of ["..", "../rules", "a/../../rules", ".git", "/tmp", "out", "a\\b", "a//b", "me/.x"]) await refused("create_page", { folder, name: "x", summary: "s" });
    for (const name of ["../x", "a/b", ".x", "about-me", "ABOUT-ME", "log", "a|b"]) await refused("create_page", { folder: "me", name, summary: "s" });
    expect(await bytes()).toEqual(before);
    expect(await fs.readdir(join(tmp, "outside"))).toEqual([]);
    // Nothing is left behind by what was refused.
    expect(await fs.readdir(join(refs, ".wiki"))).toEqual(expect.not.arrayContaining([".board.lock"]));
    expect(await fs.readdir(join(refs, ".wiki/changes")).catch(() => [])).toEqual([]);
  });
});

it("puts a page on a board and says so in get_board", async () => {
  await ok("create_board", { name: "B" });
  const r = await ok("add_items", { board: "B", items: [{ type: "note", text: "n", ref: "n" }, { type: "page", page: PAGE, beside: "n" }, { type: "arrow", from: "n", to: "n2" }].slice(0, 2) });
  expect(r.items[1]).toMatchObject({ type: "page", page: PAGE, w: 232 });
  expect((await ok("get_board", { board: "B" })).others).toMatchObject([{ type: "page", page: PAGE, claude: true }]);
  await refused("add_items", { board: "B", items: [{ type: "page", page: "rules/r.md" }] });
  await ok("undo_change", { change: r.change });
  expect((await ok("get_board", { board: "B" })).others).toEqual([]);
});

describe("the user's git repository", () => {
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.quotePath=false", "-C", root, ...args], { encoding: "utf8" });
  let ran: string;
  beforeEach(async () => {
    ran = join(tmp, "ran");
    git("init", "-q", "--initial-branch=main");
    git("config", "user.name", "U");
    git("config", "user.email", "u@example.com");
    git("add", "-A");
    git("-c", "commit.gpgSign=false", "commit", "-q", "-m", "first");
    git("config", "commit.gpgSign", "true");
    git("config", "gpg.program", "/usr/bin/false");
    for (const h of ["pre-commit", "post-commit", "reference-transaction", "post-index-change"]) {
      await fs.mkdir(join(root, ".git/hooks"), { recursive: true });
      await fs.writeFile(join(root, ".git/hooks", h), `#!/bin/sh\ntouch '${ran}'\nexit 1\n`, { mode: 0o755 });
    }
  });

  it("gets one commit of Claude's with only its files; hooks and settings stay alone", async () => {
    await fs.appendFile(join(root, "log.md"), "elsewhere\n");
    const config = await fs.readFile(join(root, ".git/config"), "utf8");
    const r = await ok("create_page", { folder: "me", name: "새 쪽", summary: "s", message: "Note the new page" });
    expect(git("show", "--name-only", "--format=%an|%ae|%s").split("\n").filter(Boolean)).toEqual(["Claude|claude@tastenote.local|Note the new page", "_index.md", "wiki/me/새 쪽.md"]);
    await ok("undo_change", { change: r.change });
    expect(git("log", "--format=%s").split("\n").filter(Boolean)).toEqual(["Undo: add 새 쪽", "Note the new page", "first"]);
    expect(git("diff", "--stat", "HEAD~2", "HEAD")).toBe("");
    expect(git("status", "--porcelain")).toBe(" M log.md\n");
    expect(await fs.readFile(join(root, ".git/config"), "utf8")).toBe(config);
    await expect(fs.access(ran)).rejects.toThrow();
  });
  it("leaves a page out that already had changes, staged or not, but still writes it", async () => {
    await fs.appendFile(join(root, PAGE), "elsewhere\n");
    await ok("edit_page", { page: PAGE, old: "One overshoot is enough.", new: "Two." });
    const other = "wiki/me/about-me.md";
    await fs.appendFile(join(root, other), "staged\n");
    git("add", other);
    await ok("edit_page", { page: other, old: "staged\n", new: "staged, then Claude\n" });
    expect(git("log", "--format=%s").trim()).toBe("first");
    expect(await read(PAGE)).toContain("Two.");
    expect(git("show", `:${other}`)).toMatch(/staged\n$/);
  });
  it("puts what the user wrote in the app in first, as theirs", async () => {
    const page = "wiki/me/about-me.md";
    const was = await read(page);
    await fs.writeFile(join(root, page), `${was}typed\n`);
    await fs.writeFile(join(refs, ".wiki/pending.json"), JSON.stringify({ [page]: { text: `${was}typed\n` } }));
    await ok("edit_page", { page: PAGE, old: "One overshoot is enough.", new: "Two." });
    const log = git("log", "--name-only", "--format=%ae|%s").split("\n").filter(Boolean);
    expect(log.slice(0, 2)).toEqual(["claude@tastenote.local|Edit Type-in-motion", PAGE]);
    expect(log[2]).toMatch(/\|Edit about-me$/);
    expect(log[2]).not.toContain("claude@");
    expect(log[3]).toBe(page);
  });
  it("writes without a commit while the user's git is busy, and commits it later", async () => {
    await fs.writeFile(join(root, ".git/index.lock"), "");
    await ok("edit_page", { page: PAGE, old: "One overshoot is enough.", new: "Two." });
    expect(git("log", "--format=%s").trim()).toBe("first");
    expect(await fs.readdir(join(root, ".git"))).toContain("index.lock");
    await fs.rm(join(root, ".git/index.lock"));
    await ok("edit_page", { page: "about-me", old: "## Habits", new: "## Ways" });
    expect(git("status", "--porcelain")).toBe("");
  });
});
