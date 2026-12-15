import { describe, expect, it, vi } from "vitest";
import { onLogout } from "./logout";

describe("a logout, restart or shutdown", () => {
  it("stops a running download without asking, then saves and closes", async () => {
    const order: string[] = [];
    await onLogout({
      stopDownloads: () => order.push("stop"),
      close: async () => void order.push("close"),
    });
    expect(order).toEqual(["stop", "close"]);
  });

  it("still closes when no download is queued", async () => {
    const close = vi.fn(async () => {});
    await onLogout({ stopDownloads: undefined, close });
    expect(close).toHaveBeenCalledOnce();
  });

  it("a failing save does not throw out of the handler (the app side lets the logout go on)", async () => {
    await expect(onLogout({ stopDownloads: () => {}, close: async () => { throw new Error("disk"); } })).resolves.toBeUndefined();
  });

  it("two requests at once close once", async () => {
    const close = vi.fn(() => new Promise<void>((r) => setTimeout(r, 5)));
    await Promise.all([onLogout({ stopDownloads: () => {}, close }), onLogout({ stopDownloads: () => {}, close })]);
    expect(close).toHaveBeenCalledOnce();
  });
});
