import { describe, expect, it } from "vitest";
import { addReply, messagesOf, unreadOf } from "./thread";

const c = (id: string) => ({ id, author: "Claude", text: id, at: "2026-12-13T10:00:00.000Z" });

describe("a thread", () => {
  it("takes a reply, trimmed and dated; an empty one changes nothing", () => {
    const t = { author: "Aylyn", text: "why?" };
    const next = addReply(t, "Aylyn", "  because\n", new Date("2026-12-13T10:00:00.000Z"));
    expect(next.replies).toEqual([{ id: expect.stringMatching(/^r-[0-9a-f]{8}$/), author: "Aylyn", text: "because", at: "2026-12-13T10:00:00.000Z" }]);
    expect(addReply(t, "Aylyn", "  ")).toBe(t);
    expect(addReply(next, "Claude", "x").replies).toHaveLength(2);
  });
  it("lists its messages, the comment first", () => {
    expect(messagesOf({ author: "Aylyn", text: "why?", replies: [c("r1")] }).map((m) => [m.id, m.author, m.text])).toEqual([["", "Aylyn", "why?"], ["r1", "Claude", "r1"]]);
  });
  it("is unread while Claude's last message is newer than the one the user has seen", () => {
    const at = (id: string, sec: number) => ({ ...c(id), at: `2026-12-13T10:00:0${sec}.000Z` });
    const t = { author: "Aylyn", text: "why?" };
    const [r1, r2, r3] = [at("r1", 1), { ...at("r2", 2), author: "Aylyn" }, at("r3", 3)];
    expect(unreadOf(t, undefined)).toBeNull();
    const seen1 = unreadOf({ ...t, replies: [r1] }, undefined)!;
    expect(unreadOf({ ...t, replies: [r1] }, seen1)).toBeNull();
    const seen3 = unreadOf({ ...t, replies: [r1, r2, r3] }, seen1)!;
    expect(seen3).not.toBeNull();
    expect(unreadOf({ ...t, replies: [r1, r2, r3] }, seen3)).toBeNull();
    // Claude took its last reply back: the older one has been read. A newer one has not.
    expect(unreadOf({ ...t, replies: [r1, r2] }, seen3)).toBeNull();
    expect(unreadOf({ ...t, replies: [r1, at("r4", 5)] }, seen3)).not.toBeNull();
    const own = { author: "Claude", text: "Shorter?", at: r1.at };
    expect(unreadOf(own, unreadOf(own, undefined)!)).toBeNull();
  });
});
