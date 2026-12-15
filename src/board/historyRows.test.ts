import { describe, expect, it } from "vitest";
import type { Version } from "../store/history";
import { historyDays, versionWhen } from "./historyRows";

const now = new Date(2026, 11, 13, 15, 0);
const v = (text: string, d: Date): Version => ({ id: text, at: d.toISOString(), who: "user", text, board: "A" });

describe("the history list", () => {
  it("groups versions by day, newest first, with the time of each", () => {
    const days = historyDays([v("c", new Date(2026, 11, 13, 14, 5)), v("b", new Date(2026, 11, 13, 9, 3)), v("a", new Date(2026, 11, 12, 22, 10)), v("z", new Date(2026, 10, 2, 8, 0)), v("y", new Date(2025, 10, 2, 8, 0))], now);
    expect(days.map((d) => [d.day, d.rows.map((r) => [r.version.text, r.time])])).toEqual([
      ["Today", [["c", "14:05"], ["b", "09:03"]]],
      ["Yesterday", [["a", "22:10"]]],
      ["2 Nov", [["z", "08:00"]]],
      ["2 Nov 2025", [["y", "08:00"]]],
    ]);
  });
  it("names a version by its day and time", () => {
    expect(versionWhen(new Date(2026, 11, 13, 14, 5).toISOString(), now)).toBe("Today 14:05");
    expect(versionWhen(new Date(2026, 10, 2, 8, 0).toISOString(), now)).toBe("2 Nov 08:00");
  });
});
