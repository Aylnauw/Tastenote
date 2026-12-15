import { describe, expect, it } from "vitest";
import { UnreadError } from "./boards";
import { saveForClose } from "./closing";

describe("saving before the window closes", () => {
  it("is ok when the save goes through", async () => {
    expect(await saveForClose(async () => {}, 50)).toEqual({ ok: true });
  });

  it("names the card files that could not be read", async () => {
    const r = await saveForClose(async () => { throw new UnreadError(["b.jpg.md", "a.jpg.md"]); }, 50);
    expect(r).toEqual({ ok: false, unread: ["a.jpg.md", "b.jpg.md"] });
  });

  it("any other failure or a save that takes too long is not ok, with no file named", async () => {
    expect(await saveForClose(async () => { throw new Error("disk full"); }, 50)).toEqual({ ok: false });
    expect(await saveForClose(() => new Promise(() => {}), 10)).toEqual({ ok: false });
  });
});
