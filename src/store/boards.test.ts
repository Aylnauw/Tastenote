import { describe, expect, it, vi } from "vitest";
import { demoEdges, demoNodes } from "../board/demo";
import type { BoardNode } from "../board/types";
import { today } from "../ingest/rules";
import { boardCounts, createBoard, createUntitled, listBoards, untitledName, nextAfterDelete, openNextAfterTrash, trashOpenBoard, loadBoard, pushBoard, UnreadError, HalfSaved, renameBoard, renameOpenBoard, safeBoardName, saveBoard, seedDemo, startup } from "./boards";
import type { BoardFs } from "./fs";
import { memoryFs } from "./memoryFs";

/** Stands in for the open board's saves, which do nothing while its folder is moved (createSync). */
const skipWhenFrozen = (frozen: { current: boolean }, save: () => Promise<void>) => () => (frozen.current ? Promise.resolve() : save());

const DEMO = "Motion refs, Dec";
const mdOf = (n: BoardNode) => (n.type === "media" ? `${(n.data as { file: string }).file}.md` : "");
const byId = (nodes: BoardNode[], id: string) => nodes.find((n) => n.id === id)!;

describe("safeBoardName", () => {
  it("trims, replaces / and :, drops leading dots, rejects blank", () => {
    expect(safeBoardName(" a/b:c ")).toBe("a-b-c");
    expect(safeBoardName("..x")).toBe("x");
    expect(safeBoardName("   ")).toBeNull();
    expect(safeBoardName("...")).toBeNull();
    expect(safeBoardName("x".repeat(150))).toBe("x".repeat(100));
  });
});

describe("createBoard", () => {
  it("writes an empty board.json", async () => {
    const fs = memoryFs();
    expect(await createBoard(fs, " Kinetic type ", [])).toEqual({ ok: true, name: "Kinetic type" });
    expect(JSON.parse((await fs.readText("Kinetic type/board.json"))!)).toEqual({ version: 1, nodes: [], edges: [] });
  });

  it("blocks a name that differs only in case, and an empty one", async () => {
    const fs = memoryFs();
    await seedDemo(fs);
    const existing = await listBoards(fs);
    expect(await createBoard(fs, "motion REFS, dec", existing)).toEqual({ ok: false, error: "exists" });
    expect(await createBoard(fs, "  ", existing)).toEqual({ ok: false, error: "empty" });
  });

  it("checks the disk too, so a stale list cannot overwrite a board", async () => {
    const fs = memoryFs();
    await seedDemo(fs);
    expect(await createBoard(fs, DEMO, [])).toEqual({ ok: false, error: "exists" });
  });
});

describe("renameBoard", () => {
  it("moves the folder: only the new name is listed and the files are kept", async () => {
    const fs = memoryFs();
    await seedDemo(fs);
    const before = await loadBoard(fs, DEMO);
    const mdCount = [...before.known.keys()].length;
    const r = await renameBoard(fs, DEMO, " Motion refs, Jan ", await listBoards(fs));
    expect(r).toEqual({ ok: true, name: "Motion refs, Jan" });
    expect((await listBoards(fs)).map((b) => b.id)).toEqual(["Motion refs, Jan"]);
    const after = await loadBoard(fs, "Motion refs, Jan");
    expect(after.nodes.length).toBe(before.nodes.length);
    expect([...after.known.keys()].length).toBe(mdCount);
    expect(await fs.readText(`${DEMO}/board.json`)).toBeNull();
    expect(await fs.readText("Motion refs, Jan/board.json")).not.toBeNull();
    expect(await fs.readText("Motion refs, Jan/APC_0057.jpg.md")).not.toBeNull();
  });

  it("refuses another board's name, by list or by disk, ignoring case", async () => {
    const fs = memoryFs();
    await createBoard(fs, "A", []);
    await createBoard(fs, "B", []);
    const list = await listBoards(fs);
    expect(await renameBoard(fs, "A", "b", list)).toEqual({ ok: false, error: "exists" });
    expect(await renameBoard(fs, "A", "B", [])).toEqual({ ok: false, error: "exists" });
    expect(await fs.readText("A/board.json")).not.toBeNull();
  });

  it("reports an empty name and a folder that is gone", async () => {
    const fs = memoryFs();
    await createBoard(fs, "A", []);
    expect(await renameBoard(fs, "A", "  ", [])).toEqual({ ok: false, error: "empty" });
    expect(await renameBoard(fs, "Gone", "X", [])).toEqual({ ok: false, error: "missing" });
    expect(await fs.readText("X/board.json")).toBeNull();
  });

  it("allows a change of case only, and the same name as a no-op", async () => {
    const fs = memoryFs();
    await createBoard(fs, "refs", []);
    const list = await listBoards(fs);
    expect(await renameBoard(fs, "refs", "Refs", list)).toEqual({ ok: true, name: "Refs" });
    expect((await listBoards(fs)).map((b) => b.id)).toEqual(["Refs"]);
    expect(await renameBoard(fs, "Refs", "Refs", await listBoards(fs))).toEqual({ ok: true, name: "Refs" });
    expect((await listBoards(fs)).map((b) => b.id)).toEqual(["Refs"]);
  });
});

const noGuard = { freeze() {}, thaw() {} };

describe("renameOpenBoard", () => {
  it("renameOpenBoard flushes before renaming, then records lastBoard", async () => {
    const real = memoryFs();
    await createBoard(real, "Old", []);
    await real.writeState({ seeded: true, lastBoard: "Old" });
    const calls: string[] = [];
    const fs: BoardFs = {
      ...real,
      renameBoard: async (a, b) => { calls.push(`rename ${a} ${b}`); await real.renameBoard(a, b); },
      writeState: async (s) => { calls.push(`state ${s.lastBoard}`); await real.writeState(s); },
    };
    const flush = async () => { calls.push("flush"); };
    const guard = { freeze: () => { calls.push("freeze"); }, thaw: () => { calls.push("thaw"); } };
    const r = await renameOpenBoard(fs, flush, guard, "Old", "New", await listBoards(real));
    expect(r).toEqual({ ok: true, name: "New" });
    expect(calls).toEqual(["flush", "freeze", "rename Old New", "state New"]);
    expect((await real.readState()).seeded).toBe(true);
  });

  it("a save attempted after the rename does not bring the old folder back", async () => {
    const fs = memoryFs();
    await createBoard(fs, "Old", []);
    const frozen = { current: false };
    const guard = { freeze: () => { frozen.current = true; }, thaw: () => { frozen.current = false; } };
    const lateSave = skipWhenFrozen(frozen, () => saveBoard(fs, "Old", [], [], new Map()).then(() => {}));
    const r = await renameOpenBoard(fs, async () => {}, guard, "Old", "New", await listBoards(fs));
    expect(r.ok).toBe(true);
    await lateSave(); // the pending/unmount flush of the still-mounted old board
    expect((await listBoards(fs)).map((b) => b.id)).toEqual(["New"]);
    expect(await fs.readText("Old/board.json")).toBeNull();
    guard.thaw();
    await lateSave();
    expect(await fs.readText("Old/board.json")).not.toBeNull(); // the guard, not luck, held it back
  });

  it("renaming to the same name freezes nothing, so a save still writes", async () => {
    const fs = memoryFs();
    await createBoard(fs, "Old", []);
    const frozen = { current: false };
    const guard = { freeze: () => { frozen.current = true; }, thaw: () => { frozen.current = false; } };
    const save = skipWhenFrozen(frozen, () => fs.writeText("Old/board.json", "saved"));
    expect(await renameOpenBoard(fs, async () => {}, guard, "Old", " Old ", await listBoards(fs))).toEqual({ ok: true, name: "Old" });
    expect(frozen.current).toBe(false);
    await save();
    expect(await fs.readText("Old/board.json")).toBe("saved");
  });

  it("thaws when the rename is refused", async () => {
    const fs = memoryFs();
    await createBoard(fs, "A", []);
    await createBoard(fs, "B", []);
    const frozen = { current: false };
    const guard = { freeze: () => { frozen.current = true; }, thaw: () => { frozen.current = false; } };
    expect(await renameOpenBoard(fs, async () => {}, guard, "A", "b", await listBoards(fs))).toEqual({ ok: false, error: "exists" });
    expect(frozen.current).toBe(false);
  });

  it("does not flush when the open folder is gone, and reports missing", async () => {
    const fs = memoryFs();
    let flushed = false;
    const r = await renameOpenBoard(fs, async () => { flushed = true; }, noGuard, "Gone", "X", []);
    expect(r).toEqual({ ok: false, error: "missing" });
    expect(flushed).toBe(false);
  });

  it("leaves lastBoard alone when the rename is refused", async () => {
    const fs = memoryFs();
    await createBoard(fs, "A", []);
    await fs.writeState({ lastBoard: "A" });
    expect(await renameOpenBoard(fs, async () => {}, noGuard, "A", " ", [])).toEqual({ ok: false, error: "empty" });
    expect((await fs.readState()).lastBoard).toBe("A");
  });
});

describe("startup", () => {
  it("seeds the demo on first run and opens it", async () => {
    const fs = memoryFs();
    const r = await startup(fs);
    expect(r.open).toBe(DEMO);
    expect(r.boards.map((b) => b.id)).toEqual([DEMO]);
    expect((await fs.readState()).seeded).toBe(true);
    expect(await fs.readText(`${DEMO}/APC_0057.jpg.md`)).not.toBeNull();
  });

  it("makes one Untitled board when every board was removed after seeding", async () => {
    const fs = memoryFs();
    await fs.writeState({ seeded: true });
    const r = await startup(fs);
    expect(r.boards.map((b) => b.id)).toEqual(["Untitled"]);
    expect(r.open).toBe("Untitled");
    expect(await fs.readText("Untitled/board.json")).not.toBeNull();
  });

  it("does not seed when boards already exist", async () => {
    const fs = memoryFs();
    await createBoard(fs, "Mine", []);
    const r = await startup(fs);
    expect(r.boards.map((b) => b.id)).toEqual(["Mine"]);
    expect((await fs.readState()).seeded).toBe(true);
  });

  it("opens lastBoard, or the first board when its folder is gone", async () => {
    const fs = memoryFs();
    await createBoard(fs, "A", []);
    await createBoard(fs, "B", []);
    await fs.writeState({ seeded: true, lastBoard: "A" });
    expect((await startup(fs)).open).toBe("A");
    await fs.writeState({ seeded: true, lastBoard: "Gone" });
    const r = await startup(fs);
    expect(r.open).toBe(r.boards[0].id);
    expect(r.open).toBe("B"); // newest board.json first
  });
});

describe("listBoards", () => {
  it("lists folders newest board.json first with the first present original as thumb", async () => {
    const fs = memoryFs();
    await seedDemo(fs);
    await createBoard(fs, "Empty", []);
    const list = await listBoards(fs);
    expect(list.map((b) => b.id)).toEqual(["Empty", DEMO]);
    expect(list[0]).toEqual({ id: "Empty", name: "Empty", thumb: null });
    // First media card in board.json order whose original exists: hvid.
    expect(list[1].thumb).toBe("/demo/vid-horizontal.jpg");
  });

  it("shows a video, PSD or AI by its preview, never by the original", async () => {
    for (const file of ["clip.mp4", "art.psd", "logo.ai"]) {
      const fs = memoryFs();
      await fs.writeText("B/board.json", JSON.stringify({ version: 1, nodes: [{ id: "n1", type: "media", position: { x: 0, y: 0 }, file, tw: 1, ar: 1 }], edges: [] }));
      await fs.copyUrl("data:,original", `B/${file}`);
      // No preview yet: the plain board icon.
      expect((await listBoards(fs))[0].thumb).toBeNull();
      await fs.copyUrl("data:,preview", `B/.thumbs/${file}.png`);
      expect((await listBoards(fs))[0].thumb).toBe("data:,preview");
    }
  });
});

describe("save → load", () => {
  it("keeps memo geometry and text, frame parents, edges and a comment pinned to a card", async () => {
    const fs = memoryFs();
    await seedDemo(fs);
    const pinned: BoardNode = { id: "c2", type: "comment", parentId: "psd", position: { x: 5, y: 6 }, data: { author: "A", text: "pin" } };
    const nodes = [...demoNodes, pinned];
    const first = await loadBoard(fs, DEMO);
    await saveBoard(fs, DEMO, nodes, demoEdges, first.known);
    const b = await loadBoard(fs, DEMO);

    const memo = byId(b.nodes, "memo");
    const src = byId(demoNodes, "memo");
    expect(memo.position).toEqual(src.position);
    expect([memo.width, memo.height]).toEqual([src.width, src.height]);
    expect(memo.data).toEqual(src.data);
    for (const id of ["hvid", "vid", "img"]) expect(byId(b.nodes, id).parentId).toBe("frame");
    expect(b.edges.map(({ id, source, target, sourceHandle, targetHandle }) => ({ id, source, target, sourceHandle, targetHandle }))).toEqual(
      demoEdges.map(({ id, source, target, sourceHandle, targetHandle }) => ({ id, source, target, sourceHandle, targetHandle })),
    );
    const c2 = byId(b.nodes, "c2");
    expect(c2.parentId).toBe("psd");
    expect(c2.position).toEqual({ x: 5, y: 6 });
    expect(c2.data).toEqual({ author: "A", text: "pin" });
    expect(b.nodes).toHaveLength(nodes.length);
  });

  it("writes only changed md and returns what is on disk", async () => {
    const fs = memoryFs();
    await seedDemo(fs);
    const b = await loadBoard(fs, DEMO);
    const before = (await fs.list(DEMO)).find((e) => e.name === "APC_0057.jpg.md")!.mtimeMs;
    const moved = b.nodes.map((n) => (n.id === "memo" ? { ...n, position: { x: 1, y: 2 } } : n));
    const k1 = await saveBoard(fs, DEMO, moved, b.edges, b.known);
    expect((await fs.list(DEMO)).find((e) => e.name === "APC_0057.jpg.md")!.mtimeMs).toBe(before);
    expect(k1).toEqual(b.known);

    const liked = moved.map((n) => (n.id === "img" && n.type === "media" ? { ...n, data: { ...n.data, verdict: "like" as const } } : n));
    const k2 = await saveBoard(fs, DEMO, liked, b.edges, k1);
    const disk = await fs.readText(`${DEMO}/APC_0057.jpg.md`);
    expect(disk).toContain('verdict: "like"');
    expect(k2.get("APC_0057.jpg.md")).toBe(disk);
  });
});

describe("unreadable files", () => {
  /** memoryFs whose readText rejects for the given paths, as an IO error would. */
  function failing(bad: string[]) {
    const fs = memoryFs();
    const readText = fs.readText.bind(fs);
    const writes: string[] = [];
    const writeText = fs.writeText.bind(fs);
    return {
      fs: {
        ...fs,
        readText: (rel: string) => (bad.includes(rel) ? Promise.reject(new Error(`EACCES ${rel}`)) : readText(rel)),
        writeText: (rel: string, text: string) => (writes.push(rel), writeText(rel, text)),
      },
      raw: fs,
      writes,
    };
  }

  it("an md that cannot be read keeps its card and is never written over", async () => {
    const { fs, raw, writes } = failing([`${DEMO}/APC_0057.jpg.md`]);
    await seedDemo(raw);
    const before = await raw.readText(`${DEMO}/APC_0057.jpg.md`);
    const b = await loadBoard(fs, DEMO);
    const img = byId(b.nodes, "img");
    expect(img.type).toBe("media");
    expect(img.data).toMatchObject({ file: "APC_0057.jpg", verdict: null });
    // Even when the user changes that card, the md the app could not read stays as it is.
    const liked = b.nodes.map((n) => (n.id === "img" && n.type === "media" ? { ...n, data: { ...n.data, verdict: "like" as const } } : n));
    const k = await saveBoard(fs, DEMO, liked, b.edges, b.known);
    await saveBoard(fs, DEMO, liked, b.edges, k);
    expect(writes).not.toContain(`${DEMO}/APC_0057.jpg.md`);
    expect(writes).toContain(`${DEMO}/board.json`);
    expect(await raw.readText(`${DEMO}/APC_0057.jpg.md`)).toBe(before);
  });

  it("a card file that stops being readable after load: the save names it, and everything else is on disk", async () => {
    const raw = memoryFs();
    await seedDemo(raw);
    const bad = `${DEMO}/APC_0057.jpg.md`;
    let broken = false;
    const readText = raw.readText.bind(raw);
    const fs = { ...raw, readText: (rel: string) => (broken && rel === bad ? Promise.reject(new Error("EACCES")) : readText(rel)) };
    const b = await loadBoard(fs, DEMO);
    broken = true;
    // The user likes two cards, one of which is the unreadable one, and moves a third.
    const media = b.nodes.filter((n) => n.type === "media");
    const other = media.find((n) => n.id !== "img")!;
    const changed = b.nodes.map((n) =>
      n.id === "img" && n.type === "media" ? { ...n, data: { ...n.data, verdict: "like" as const } }
      : n.id === other.id && n.type === "media" ? { ...n, data: { ...n.data, verdict: "dislike" as const } }
      : n.id === "vid" ? { ...n, position: { x: 999, y: 999 } } : n);
    const r = await pushBoard(fs, DEMO, changed, b.edges, b.known, b.base);
    expect(r.error).toBeInstanceOf(UnreadError);
    expect((r.error as UnreadError).files).toEqual(["APC_0057.jpg.md"]);
    expect(await raw.readText(`${DEMO}/${mdOf(other)}`)).toContain('verdict: "dislike"');
    expect(await raw.readText(`${DEMO}/board.json`)).toContain("999");
  });

  it("a save that stops halfway, then a value set back by hand: no in-between md stays on disk (item 7)", async () => {
    const raw = memoryFs();
    await seedDemo(raw);
    const b0 = await loadBoard(raw, DEMO);
    const media = b0.nodes.filter((n) => n.type === "media");
    const [a, c] = [media.find((n) => n.id === "img")!, media.find((n) => n.id !== "img")!];
    const failOn = `${DEMO}/${mdOf(c)}`;
    let failing = true;
    const fs = { ...raw, writeText: (rel: string, text: string) => (failing && rel === failOn ? Promise.reject(new Error("disk full")) : raw.writeText(rel, text)) };
    const before = await raw.readText(`${DEMO}/${mdOf(a)}`);
    const set = (v: "like" | "dislike" | null) => (n: BoardNode) => (n.id === a.id && n.type === "media" ? { ...n, data: { ...n.data, verdict: v } } : n.id === c.id && n.type === "media" ? { ...n, data: { ...n.data, verdict: "like" as const } } : n);
    // Both cards are liked: the first md is written, the second fails.
    const r1 = await pushBoard(fs, DEMO, b0.nodes.map(set("like")), b0.edges, b0.known, b0.base).catch((e: unknown) => ({ failed: e }));
    expect(await raw.readText(`${DEMO}/${mdOf(a)}`)).toContain('verdict: "like"');
    // The first card is put back as it was by hand, and the save is tried again.
    failing = false;
    const known = "failed" in r1 ? (r1.failed as { known?: Map<string, string> }).known ?? b0.known : r1.known;
    await pushBoard(fs, DEMO, b0.nodes.map((n) => (n.id === c.id && n.type === "media" ? { ...n, data: { ...n.data, verdict: "like" as const } } : n)), b0.edges, known, b0.base);
    expect(await raw.readText(`${DEMO}/${mdOf(a)}`)).toBe(before);
    expect(await raw.readText(`${DEMO}/${mdOf(c)}`)).toContain('verdict: "like"');
  });

  it("board.json failing after an md went through: the md stays known (item 7)", async () => {
    const raw = memoryFs();
    await seedDemo(raw);
    const b0 = await loadBoard(raw, DEMO);
    const fs = { ...raw, swapText: () => Promise.reject(new Error("disk full")) };
    // The card is liked and moved: the md goes out, then board.json fails.
    const liked = b0.nodes.map((n) => (n.id === "img" && n.type === "media" ? { ...n, position: { x: 777, y: 777 }, data: { ...n.data, verdict: "like" as const } } : n));
    const err = await pushBoard(fs, DEMO, liked, b0.edges, b0.known, b0.base).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HalfSaved);
    const md = `${(b0.nodes.find((n) => n.id === "img") as { data: { file: string } }).data.file}.md`;
    expect((err as HalfSaved).known.get(md)).toContain('verdict: "like"');
    expect(await raw.readText(`${DEMO}/${md}`)).toContain('verdict: "like"');
  });

  it("a board.json that cannot be read goes the broken-board way: kept as .bak, cards rebuilt", async () => {
    const { fs, raw } = failing([`${DEMO}/board.json`]);
    await seedDemo(raw);
    const b = await loadBoard(fs, DEMO);
    const names = (await raw.list(DEMO)).map((e) => e.name);
    expect(names.some((n) => /^board\.json\.\d{8}-\d{6}\.bak$/.test(n))).toBe(true);
    expect(b.nodes.length).toBeGreaterThan(0);
    expect(b.nodes.every((n) => n.type === "media")).toBe(true);
  });

  it("listBoards and startup still list every board when one board.json cannot be read", async () => {
    const { fs, raw } = failing([`${DEMO}/board.json`]);
    await seedDemo(raw);
    await createBoard(raw, "Other", []);
    await raw.writeState({ seeded: true, lastBoard: "Other" });
    const list = await listBoards(fs);
    expect(list.map((b) => b.id).sort()).toEqual([DEMO, "Other"].sort());
    expect(list.find((b) => b.id === DEMO)!.thumb).toBeNull();
    expect(await startup(fs)).toMatchObject({ open: "Other" });
  });
});

describe("seedDemo added date", () => {
  it("writes added: <today> on every demo media md", async () => {
    const fs = memoryFs();
    await seedDemo(fs);
    const b = await loadBoard(fs, DEMO);
    const media = b.nodes.filter((n) => n.type === "media");
    expect(media.length).toBeGreaterThan(0);
    for (const n of media) expect((n as { data: { added?: string } }).data.added).toBe(today());
  });
});

describe("loadBoard previews", () => {
  it("reads .thumbs for a video card and tolerates a missing folder", async () => {
    const fs = memoryFs();
    const node = { id: "n1", type: "media", position: { x: 0, y: 0 }, data: { kind: "Video", name: "clip.mov", file: "clip.mov", src: "", tw: 100, ar: 1, verdict: null } } as BoardNode;
    await saveBoard(fs, "B", [node], [], new Map());
    await fs.copyUrl("data:,x", "B/clip.mov");
    expect((await loadBoard(fs, "B")).nodes.find((n) => n.type === "media")).toMatchObject({ data: { src: "" } });
    await fs.copyUrl("data:,thumb", "B/.thumbs/clip.mov.png");
    const n = (await loadBoard(fs, "B")).nodes.find((x) => x.type === "media") as { data: { src: string } };
    expect(n.data.src).toBe("data:,thumb");
  });
});

describe("boardCounts", () => {
  it("counts media cards and the files that are not board.json, .bak, dot files or .thumbs", async () => {
    const fs = memoryFs();
    const media = (id: string) => ({ id, type: "media", position: { x: 0, y: 0 }, file: `${id}.png` });
    const board = { version: 1, nodes: [media("a"), media("b"), { id: "m", type: "memo", position: { x: 0, y: 0 } }], edges: [] };
    await fs.writeText("B/board.json", JSON.stringify(board));
    await fs.writeText("B/board.json.20260101-000000.bak", "{}");
    await fs.writeText("B/.DS_Store", "x");
    await fs.writeText("B/.thumbs/a.png", "x");
    for (const f of ["a.png", "b.png", "c.png", "a.png.md", "b.png.md"]) await fs.writeText(`B/${f}`, "x");
    expect(await boardCounts(fs, "B")).toEqual({ cards: 2, notes: 1, comments: 0, frames: 0, drawings: 0, pages: 0, files: 5 });
  });

  it("counts notes, comments, frames, drawings and pages as well as cards (round 14)", async () => {
    const fs = memoryFs();
    const at = { x: 0, y: 0 };
    const nodes = [
      { id: "a", type: "media", position: at, file: "a.png" },
      { id: "m1", type: "memo", position: at },
      { id: "m2", type: "memo", position: at },
      { id: "c", type: "comment", position: at },
      { id: "f", type: "frame", position: at },
      { id: "i", type: "ink", position: at },
      { id: "p", type: "page", position: at },
      { id: "x", type: "hologram", position: at },
    ];
    await fs.writeText("B/board.json", JSON.stringify({ version: 1, nodes, edges: [] }));
    expect(await boardCounts(fs, "B")).toEqual({ cards: 1, notes: 2, comments: 1, frames: 1, drawings: 1, pages: 1, files: 0 });
  });

  it("reads 0 cards from a board.json it cannot parse", async () => {
    const fs = memoryFs();
    await fs.writeText("B/board.json", "{nope");
    await fs.writeText("B/a.png", "x");
    expect(await boardCounts(fs, "B")).toEqual({ cards: 0, notes: 0, comments: 0, frames: 0, drawings: 0, pages: 0, files: 1 });
  });
});

describe("nextAfterDelete", () => {
  const ref = (id: string) => ({ id, name: id, thumb: null });
  it("picks the first board that is left, or null", () => {
    expect(nextAfterDelete([ref("a"), ref("b"), ref("c")], "a")).toBe("b");
    expect(nextAfterDelete([ref("a"), ref("b")], "b")).toBe("a");
    expect(nextAfterDelete([ref("a")], "a")).toBeNull();
  });
});

describe("trashBoard (memoryFs)", () => {
  it("removes the board and only that board", async () => {
    const fs = memoryFs();
    await createBoard(fs, "A", []);
    await createBoard(fs, "AB", []);
    await fs.writeText("A/x.md", "x");
    await fs.trashBoard("A");
    expect((await listBoards(fs)).map((b) => b.id)).toEqual(["AB"]);
    await expect(fs.trashBoard("A")).rejects.toThrow();
  });
});

describe("trashOpenBoard", () => {
  it("flushes, freezes and stays frozen after the trash", async () => {
    const fs = memoryFs();
    await createBoard(fs, "A", []);
    const log: string[] = [];
    const guard = { freeze: () => log.push("freeze"), thaw: () => log.push("thaw") };
    await trashOpenBoard(fs, async () => void log.push("flush"), guard, "A");
    expect(log).toEqual(["flush", "freeze"]);
    expect(await listBoards(fs)).toEqual([]);
  });

  it("thaws and rethrows when the trash fails", async () => {
    const fs = memoryFs();
    const log: string[] = [];
    const guard = { freeze: () => log.push("freeze"), thaw: () => log.push("thaw") };
    await createBoard(fs, "A", []);
    const refusing: BoardFs = { ...fs, trashBoard: async () => { throw new Error("refused"); } };
    await expect(trashOpenBoard(refusing, async () => {}, guard, "A")).rejects.toThrow("refused");
    expect(log).toEqual(["freeze", "thaw"]);
  });

  it("stays frozen when the folder is already gone", async () => {
    const fs = memoryFs();
    const log: string[] = [];
    const guard = { freeze: () => log.push("freeze"), thaw: () => log.push("thaw") };
    await trashOpenBoard(fs, async () => {}, guard, "Gone");
    expect(log).toEqual(["freeze"]);
  });
});

describe("openNextAfterTrash", () => {
  it("opens the next board, or makes Untitled when none is left", async () => {
    const fs = memoryFs();
    await createBoard(fs, "B", []);
    const opened: string[] = [];
    expect(await openNextAfterTrash(fs, "A", async (n) => (opened.push(n), true))).toMatchObject({ opened: true });
    const empty = memoryFs();
    expect((await openNextAfterTrash(empty, "A", async (n) => (opened.push(n), true))).opened).toBe(true);
    expect(opened).toEqual(["B", "Untitled"]);
    expect(await empty.readText("Untitled/board.json")).not.toBeNull();
  });

  it("never throws after the trash: a failed Untitled or a failed open only means nothing opened", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const fs = memoryFs();
    const noWrite: BoardFs = { ...fs, writeText: async () => { throw new Error("disk full"); } };
    const open = vi.fn(async () => true);
    expect(await openNextAfterTrash(noWrite, "A", open)).toEqual({ opened: false, rest: [] });
    expect(open).not.toHaveBeenCalled();
    await createBoard(fs, "B", []);
    expect((await openNextAfterTrash(fs, "A", async () => false)).opened).toBe(false);
    expect((await openNextAfterTrash(fs, "A", async () => { throw new Error("x"); })).opened).toBe(false);
    quiet.mockRestore();
  });
});

describe("untitled boards", () => {
  it("names the next free Untitled", () => {
    expect(untitledName([])).toBe("Untitled");
    expect(untitledName(["untitled", "Untitled 2"])).toBe("Untitled 3");
  });

  it("makes Untitled, then Untitled 2", async () => {
    const fs = memoryFs();
    const a = await createUntitled(fs, []);
    const b = await createUntitled(fs, []);
    expect(a).toEqual({ ok: true, name: "Untitled" });
    expect(b).toEqual({ ok: true, name: "Untitled 2" });
  });
});
