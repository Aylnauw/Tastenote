import { describe, expect, it } from "vitest";
import { RefLooks } from "./refs";

const card = { items: [{ file: "a.png", x: 0, y: 0, w: 100, h: 100 }] };
const entry = (name: string, isDir = false) => ({ name, isDir, size: 1, mtime: 1 });
const fs = {
  list: async (path: string) => {
    await new Promise((r) => setTimeout(r, 5));
    return path === "" ? [entry("Posters", true), entry(".wiki", true)] : [entry("board.json"), entry("a.png")];
  },
  readText: async (path: string) => (path.endsWith("board.json") ? JSON.stringify(card) : ""),
  fileUrl: (path: string) => path,
  watch: () => () => {},
} as unknown as ConstructorParameters<typeof RefLooks>[0];

describe("RefLooks.all", () => {
  it("waits for a board that is already being read", async () => {
    const looks = new RefLooks(fs);
    const [first, second] = await Promise.all([looks.all(), looks.all()]);
    expect(first.map((c) => c.card.file)).toEqual(["a.png"]);
    expect(second).toEqual(first);
    looks.stop();
  });
});
