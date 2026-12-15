import { describe, expect, it } from "vitest";
import { memoryFs } from "./memoryFs";

const fakeStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("memoryFs", () => {
  it("writes then reads; missing file is null", async () => {
    const fs = memoryFs();
    await fs.writeText("B/board.json", "{}");
    expect(await fs.readText("B/board.json")).toBe("{}");
    expect(await fs.readText("B/none")).toBeNull();
  });

  it("lists immediate children, implying folders; missing folder is empty", async () => {
    const fs = memoryFs();
    await fs.writeText("B/board.json", "{}");
    await fs.writeText("B/sub/x.md", "x");
    expect(await fs.list("")).toEqual([expect.objectContaining({ name: "B", isDir: true })]);
    const inB = await fs.list("B");
    expect(inB.map((e) => [e.name, e.isDir]).sort()).toEqual([["board.json", false], ["sub", true]]);
    expect(await fs.list("Nope")).toEqual([]);
  });

  it("lists file size in bytes, 0 for folders", async () => {
    const fs = memoryFs();
    await fs.writeText("B/a.md", "héllo");
    await fs.writeText("B/sub/x", "x");
    const inB = new Map((await fs.list("B")).map((e) => [e.name, e.size]));
    expect(inB.get("a.md")).toBe(6);
    expect(inB.get("sub")).toBe(0);
  });

  it("mtimeMs increases on each write", async () => {
    const fs = memoryFs();
    await fs.writeText("B/a", "1");
    const t1 = (await fs.list("B"))[0].mtimeMs;
    await fs.writeText("B/a", "2");
    expect((await fs.list("B"))[0].mtimeMs).toBeGreaterThan(t1);
  });

  it("renames, carrying the stored url", async () => {
    const fs = memoryFs();
    await fs.writeText("B/a.md", "hi");
    await fs.rename("B/a.md", "B/b.md");
    expect(await fs.readText("B/a.md")).toBeNull();
    expect(await fs.readText("B/b.md")).toBe("hi");
    await fs.copyUrl("/demo/a.jpg", "B/a.jpg");
    await fs.rename("B/a.jpg", "B/c.jpg");
    expect(fs.fileUrl("B/c.jpg")).toBe("/demo/a.jpg");
  });

  it("copyUrl records the url", async () => {
    const fs = memoryFs();
    await fs.copyUrl("/demo/a.jpg", "B/a.jpg");
    expect(fs.fileUrl("B/a.jpg")).toBe("/demo/a.jpg");
  });

  it("importBytes picks Finder-style names and keeps the bytes url", async () => {
    const fs = memoryFs();
    const a = await fs.importBytes("B", "x.png", new Uint8Array([1, 2]));
    const b = await fs.importBytes("B", "x.png", new Uint8Array([3]));
    expect([a.file, b.file]).toEqual(["x.png", "x 2.png"]);
    expect(a).toEqual({ file: "x.png", size: 2 });
    expect(fs.fileUrl("B/x 2.png")).not.toBe("");
    expect((await fs.list("B")).map((e) => e.name).sort()).toEqual(["x 2.png", "x.png"]);
    expect(await fs.makePreview("B", "x.png")).toBe(false);
    await expect(fs.importFile("B", "/a.png")).rejects.toThrow("not in the browser");
    await expect(fs.savePastedImage("B", "general")).rejects.toThrow("not in the browser");
  });

  it("persists across instances with the same storageKey", async () => {
    const ls = fakeStorage();
    const a = memoryFs("k", ls);
    await a.writeText("B/board.json", "{}");
    await a.copyUrl("/u.jpg", "B/u.jpg");
    await a.writeState({ lastBoard: "B", seeded: true });
    const b = memoryFs("k", ls);
    expect(await b.readText("B/board.json")).toBe("{}");
    expect(b.fileUrl("B/u.jpg")).toBe("/u.jpg");
    expect(await b.readState()).toEqual({ lastBoard: "B", seeded: true });
    await b.writeText("B/n", "2");
    expect((await b.list("B")).find((e) => e.name === "n")!.mtimeMs).toBeGreaterThan(
      (await b.list("B")).find((e) => e.name === "board.json")!.mtimeMs,
    );
  });

  it("tolerates a corrupt snapshot and empty state", async () => {
    const ls = fakeStorage();
    ls.setItem("k", "not json");
    const fs = memoryFs("k", ls);
    expect(await fs.list("")).toEqual([]);
    expect(await fs.readState()).toEqual({});
  });

  it("renameBoard moves every file under the folder and refuses an existing target", async () => {
    const fs = memoryFs();
    await fs.writeText("A/board.json", "a");
    await fs.writeText("A/x.md", "x");
    await fs.writeText("B/board.json", "b");
    await expect(fs.renameBoard("A", "B")).rejects.toThrow();
    await expect(fs.renameBoard("Gone", "C")).rejects.toThrow();
    await fs.renameBoard("A", "C");
    expect((await fs.list("")).map((e) => e.name).sort()).toEqual(["B", "C"]);
    expect(await fs.readText("C/x.md")).toBe("x");
    expect(await fs.readText("A/x.md")).toBeNull();
  });

  it("swapText writes only on a match", async () => {
    const fs = memoryFs();
    expect(await fs.swapText("A/board.json", "old", "x")).toEqual({ ok: false, current: null });
    expect(await fs.swapText("A/board.json", null, "a")).toEqual({ ok: true, current: "a" });
    expect(await fs.swapText("A/board.json", null, "b")).toEqual({ ok: false, current: "a" });
    expect(await fs.readText("A/board.json")).toBe("a");
  });
});
