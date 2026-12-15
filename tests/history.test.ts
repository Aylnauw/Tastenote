import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe as group, expect, it } from "vitest";
import { initRepo, openRepo } from "../mcp/src/git";
import { commitUserChanges, touching } from "../src/store/autoCommit";
import { boardHistory, commitMessage, commitPending, describe, readVersion, type Repo, restoreItem } from "../src/store/history";
import { fromFiles } from "../src/store/format";
import { parseBoard } from "../src/store/merge";
import { nodeFs } from "./nodeFs";

const note = (id: string, x = 0, text = "n") => ({ id, position: { x, y: 0 }, type: "memo", data: { text, author: "A" } });
const card = (id: string, file: string) => ({ id, position: { x: 0, y: 0 }, type: "media", file, tw: 200, ar: 1 });
const board = (...nodes: unknown[]) => ({ version: 1 as const, nodes, edges: [] });
const json = (...nodes: unknown[]) => `${JSON.stringify(board(...nodes), null, 2)}\n`;

group("describe", () => {
  it("says what was added, removed, moved and changed", () => {
    expect(describe(board(), board(note("a"), note("b")), [])).toBe("Added 2 notes");
    expect(describe(board(note("a"), card("c", "v.mp4")), board(), [])).toBe("Removed 1 note and 1 file");
    expect(describe(board(note("a"), note("b")), board(note("a", 9), note("b", 9)), [])).toBe("Moved 2 notes");
    expect(describe(board(note("a")), board(note("a", 0, "new"), note("b")), [])).toBe("Added 1 note, changed 1 note");
  });
  it("says replies and resolved threads", () => {
    const thread = (data: object) => ({ id: "t", position: { x: 0, y: 0 }, type: "comment", data: { author: "A", text: "?", ...data } });
    const r = { id: "r", author: "A", text: "x", at: "2026-12-13T10:00:00.000Z" };
    expect(describe(board(thread({})), board(thread({ replies: [r] })), [])).toBe("Replied to 1 comment");
    expect(describe(board(thread({})), board(thread({ at: r.at, replies: [r] })), [])).toBe("Replied to 1 comment");
    expect(describe(board(thread({})), board(thread({ resolved: true, replies: [r] })), [])).toBe("Resolved 1 comment");
    expect(describe(board(thread({ resolved: true })), board(thread({})), [])).toBe("Changed 1 comment");
  });
  it("counts a card whose md changed, once", () => {
    const b = board(card("c", "v.mp4"));
    expect(describe(b, b, ["v.mp4.md"])).toBe("Changed 1 card");
    expect(describe(board(), b, ["v.mp4.md"])).toBe("Added 1 file");
  });
  it("names a whole board, and says little about one it cannot read", () => {
    expect(describe(null, board(), [])).toBe("Created the board");
    expect(describe(board(), null, [])).toBe("Deleted the board");
    expect(describe("broken", board(), [])).toBe("Changed the board");
  });
});

group("a board's history", () => {
  let root: string;
  let repo: Repo;
  const home = process.env.HOME;
  const put = async (rel: string, text: string) => {
    await mkdir(join(root, rel, ".."), { recursive: true });
    await writeFile(join(root, rel), text);
  };
  const texts = async (name: string) => (await boardHistory(repo, name)).map((v) => v.text);

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "tastenote-history-"));
    await writeFile(join(root, ".gitconfig"), "[user]\n\tname = 김하늘\n");
    process.env.HOME = root;
    repo = await initRepo(root);
  });
  afterEach(async () => {
    process.env.HOME = home;
    await rm(root, { recursive: true, force: true });
  });

  it("brings a deleted page card back, on its own and with its board", async () => {
    const page = { id: "page-1", position: { x: 3, y: 4 }, type: "page", data: { page: "wiki/a/한글.md" } };
    await put("A/board.json", json(note("a"), page));
    await commitPending(repo);
    await put("A/board.json", json(note("a")));
    await commitPending(repo);
    const [, first] = await boardHistory(repo, "A");
    expect(await texts("A")).toEqual(["Removed 1 page card", "History started"]);
    const old = parseBoard((await repo.files(first.id, "A")).find(([f]) => f === "board.json")![1])!;
    expect(restoreItem(board(note("a")), old, "page-1")?.nodes).toEqual([note("a"), page]);
    expect(fromFiles({ board: old, md: new Map(), files: new Set(), fileUrl: () => "" }).nodes.map((n) => n.type)).toEqual(["memo", "page"]);
  });
  it("starts with one commit per board, then one per changed board", async () => {
    await put("A/board.json", json());
    await put("B/board.json", json());
    expect(await commitPending(repo)).toBe(3); // the two boards and .gitignore
    expect(await texts("A")).toEqual(["History started"]);
    await put("A/board.json", json(note("a")));
    await put("B/link.md", "x");
    expect(await commitPending(repo)).toBe(2);
    expect(await texts("A")).toEqual(["Added 1 note", "History started"]);
    expect(await commitPending(repo)).toBe(0);
    const [v] = await boardHistory(repo, "A");
    expect(v).toMatchObject({ who: "user", board: "A" });
    expect(v.id).toMatch(/^[0-9a-f]{40}$/);
    expect(Date.parse(v.at)).toBeGreaterThan(0);
  });

  it("tells Claude's commits apart", async () => {
    await put("A/board.json", json());
    await commitPending(repo, "claude");
    expect((await boardHistory(repo, "A"))[0].who).toBe("claude");
  });

  it("reads a version back, md files included", async () => {
    await put("모션/board.json", json(card("c", "영상.mp4")));
    await put("모션/영상.mp4.md", "---\nkind: \"Video\"\n---\n메모\n");
    await put("모션/link.md", "l");
    await commitPending(repo);
    const [v] = await boardHistory(repo, "모션");
    await put("모션/board.json", json());
    const then = await readVersion(repo, v);
    expect(then.board).toBe(json(card("c", "영상.mp4")));
    expect([...then.md].map(([k, t]) => [k.normalize("NFC"), t]).sort()).toEqual([["link.md", "l"], ["영상.mp4.md", "---\nkind: \"Video\"\n---\n메모\n"]]);
  });

  for (const [what, from, to] of [["a rename", "Old", "New"], ["a rename in case only", "refs", "Refs"], ["a Korean name in NFD", "가나".normalize("NFD"), "다라".normalize("NFD")]]) {
    it(`survives ${what}`, async () => {
      await put(`${from}/board.json`, json(note("a")));
      await commitPending(repo);
      await rename(join(root, from), join(root, to));
      await commitPending(repo);
      await put(`${to}/board.json`, json(note("a"), note("b")));
      await commitPending(repo);
      const all = await boardHistory(repo, to);
      expect(all.map((v) => v.text)).toEqual(["Added 1 note", `Renamed from "${from.normalize("NFC")}"`, "History started"]);
      expect((await readVersion(repo, all[2])).board).toBe(json(note("a")));
    });
  }

  it("does not give a new board the history of a deleted one with its name", async () => {
    await put("A/board.json", json(note("a")));
    await commitPending(repo);
    await rm(join(root, "A"), { recursive: true });
    await commitPending(repo);
    await put("A/board.json", json(note("z", 7, "other")));
    await commitPending(repo);
    expect(await texts("A")).toEqual(["Created the board"]);
  });

  it("uses the Mac's git name", async () => {
    await put("A/board.json", json());
    await commitPending((await openRepo(root))!);
    expect(execFileSync("git", ["-C", root, "log", "-1", "--format=%an"], { encoding: "utf8" }).trim()).toBe("김하늘");
  });
});

group("the app's commits", () => {
  it("commit the boards' changes when history is on, and do nothing when it is off", async () => {
    const root = await mkdtemp(join(tmpdir(), "tastenote-app-history-"));
    const fs = nodeFs(root);
    let writes = 0;
    const watched = touching(fs, () => writes++);
    await mkdir(join(root, "A"));
    await watched.writeText("A/board.json", json());
    await commitUserChanges(fs);
    expect((await fs.history()).state).toBe("off");

    await (await fs.history()).start();
    await commitUserChanges(fs);
    await watched.swapText("A/board.json", json(), json(note("a")));
    await watched.swapText("A/board.json", "stale", "x");
    await watched.swapText("A/board.json", json(note("a")), json(note("a")));
    await commitUserChanges(fs);
    const h = await fs.history();
    expect(h.state).toBe("on");
    expect(await h.locked(async (r) => (await boardHistory(r, "A")).map((v) => v.text))).toEqual(["Added 1 note", "History started"]);
    expect(writes).toBe(2); // the write and the one swap that changed something
    await rm(root, { recursive: true, force: true });
  });
});

group("speed", () => {
  it("lists a board's versions within 300 ms with 1,000 commits", async () => {
    const root = await mkdtemp(join(tmpdir(), "tastenote-history-speed-"));
    await mkdir(join(root, "A"));
    await writeFile(join(root, "A", "board.json"), json());
    const repo = await initRepo(root);
    await commitPending(repo);
    // 1,000 commits the quick way: one stream, the messages the app writes.
    const stream = Array.from({ length: 1000 }, (_, i) => {
      const text = json(note("a", i));
      const msg = commitMessage(`Moved ${i} notes`, i % 4 ? "A" : "B");
      return `commit refs/heads/main\ncommitter x <${i % 3 ? "you" : "claude"}@tastenote.local> ${1_760_000_000 + i} +0000\ndata ${Buffer.byteLength(msg)}\n${msg}\n${i ? "" : "from refs/heads/main^0\n"}M 100644 inline ${i % 4 ? "A" : "B"}/board.json\ndata ${Buffer.byteLength(text)}\n${text}\n`;
    }).join("");
    execFileSync("git", ["-C", root, "fast-import", "--quiet", "--force"], { input: stream });
    const times: number[] = [];
    let found = 0;
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      found = (await boardHistory(repo, "A")).length;
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    console.log(`PERF history of 1,001 commits: ${times[2].toFixed(1)}ms, ${found} on this board`);
    expect(found).toBe(751);
    expect(times[2]).toBeLessThanOrEqual(300);
    await rm(root, { recursive: true, force: true });
  });
});
