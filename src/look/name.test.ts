import { describe, expect, it } from "vitest";
import { shortName } from "./LookPanel";

describe("a board's name under a result", () => {
  it("keeps a short one whole", () => expect(shortName("Looks")).toBe("Looks"));
  it("keeps the end, where boards differ", () => {
    const one = shortName("겨울 작업 모음, 아주 긴 이름의 두 번째 보드");
    expect(one.endsWith("두 번째 보드")).toBe(true);
    expect(one).not.toBe(shortName("겨울 작업 모음, 아주 긴 이름의 첫 번째 보드"));
    expect([...one].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0)).toBeLessThanOrEqual(28);
  });
});
