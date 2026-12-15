import { describe, expect, it } from "vitest";
import { createBoardUndo, untrashErrorText } from "./boardUndo";
import { memoryFs } from "./memoryFs";
import { renameErrorText } from "../board/boardList";
import { renameBoard, listBoards } from "./boards";

/** The ops over a memory folder, as the app does them (without its windows). */
function over() {
  const fs = memoryFs();
  const calls: string[] = [];
  const ops = {
    rename: async (from: string, to: string) => {
      calls.push(`rename ${from}>${to}`);
      const r = await renameBoard(fs, from, to, await listBoards(fs));
      return r.ok ? null : renameErrorText(r.error);
    },
    trash: async (name: string) => {
      calls.push(`trash ${name}`);
      return { where: await fs.trashBoard(name) };
    },
    untrash: async (where: string, name: string, _open: boolean) => {
      calls.push(`untrash ${name}`);
      return fs.untrashBoard(where, name).then(() => null, (e: unknown) => untrashErrorText(name, e));
    },
  };
  const names = async () => (await fs.list("")).filter((e) => e.isDir).map((e) => e.name).sort();
  return { fs, ops, calls, names };
}

describe("board undo", () => {
  it("undoes a rename, then redoes it (round 12)", async () => {
    const { fs, ops, names } = over();
    await fs.writeText("A/board.json", "{}");
    const u = createBoardUndo(ops);
    await ops.rename("A", "B");
    u.record({ kind: "rename", from: "A", to: "B" });
    expect(await names()).toEqual(["B"]);
    expect(await u.undo()).toEqual({ text: "Renamed back to “A”", error: false });
    expect(await names()).toEqual(["A"]);
    expect(await u.redo()).toEqual({ text: "Renamed to “B” again", error: false });
    expect(await names()).toEqual(["B"]);
    expect(u.has("redo")).toBe(false);
  });

  it("brings a board back from the Trash with everything in it, and can trash it again (round 14)", async () => {
    const { fs, ops, names } = over();
    await fs.writeText("A/board.json", '{"version":1}');
    await fs.writeText("A/a.png.md", "words");
    const u = createBoardUndo(ops);
    const t = (await ops.trash("A")) as { where: string };
    u.record({ kind: "trash", name: "A", where: t.where, open: false });
    expect(await names()).toEqual([]);
    expect((await u.undo())?.text).toBe("Brought “A” back from the Trash");
    expect(await names()).toEqual(["A"]);
    expect(await fs.readText("A/a.png.md")).toBe("words");
    expect((await u.redo())?.text).toBe("Moved “A” to the Trash again");
    expect(await names()).toEqual([]);
    // The second trip has its own place in the Trash.
    expect((await u.undo())?.error).toBe(false);
    expect(await fs.readText("A/board.json")).toBe('{"version":1}');
  });

  it("goes back through several actions in order, and a new action ends the redo", async () => {
    const { fs, ops, names } = over();
    await fs.writeText("A/board.json", "{}");
    const u = createBoardUndo(ops);
    await ops.rename("A", "B");
    u.record({ kind: "rename", from: "A", to: "B" });
    const t = (await ops.trash("B")) as { where: string };
    u.record({ kind: "trash", name: "B", where: t.where, open: false });
    await u.undo();
    expect(await names()).toEqual(["B"]);
    await u.undo();
    expect(await names()).toEqual(["A"]);
    expect(u.has("redo")).toBe(true);
    await ops.rename("A", "C");
    u.record({ kind: "rename", from: "A", to: "C" });
    expect(u.has("redo")).toBe(false);
  });

  it("says why when the name is taken, and works on a second try once it is free", async () => {
    const { fs, ops, names } = over();
    await fs.writeText("A/board.json", "{}");
    const u = createBoardUndo(ops);
    const t = (await ops.trash("A")) as { where: string };
    u.record({ kind: "trash", name: "A", where: t.where, open: false });
    await fs.writeText("A/board.json", '{"mine":true}');
    expect(await u.undo()).toEqual({ text: "Couldn't bring “A” back: another board already has that name. Rename that one, then press ⌘Z again.", error: true });
    expect(await fs.readText("A/board.json")).toBe('{"mine":true}');
    expect(u.has("undo")).toBe(true);
    await ops.rename("A", "Mine");
    expect((await u.undo())?.error).toBe(false);
    expect(await names()).toEqual(["A", "Mine"]);
    expect(await fs.readText("A/board.json")).toBe("{}");
  });

  it("says so when the folder left the Trash, and does nothing while one step runs", async () => {
    const { ops } = over();
    const u = createBoardUndo(ops);
    u.record({ kind: "trash", name: "Z", where: "trash/9/Z", open: false });
    expect((await u.undo())?.text).toBe("Couldn't bring “Z” back: it is no longer in the Trash.");
    expect(await u.undo()).toBeNull();
    expect(await u.redo()).toBeNull();
  });

  it("a rename back onto a name now in use says that, and the folders stay as they are", async () => {
    const { fs, ops, names } = over();
    await fs.writeText("A/board.json", "{}");
    const u = createBoardUndo(ops);
    await ops.rename("A", "B");
    u.record({ kind: "rename", from: "A", to: "B" });
    await fs.writeText("A/board.json", "{}");
    expect(await u.undo()).toEqual({ text: "A board with that name already exists.", error: true });
    expect(await names()).toEqual(["A", "B"]);
  });
});
