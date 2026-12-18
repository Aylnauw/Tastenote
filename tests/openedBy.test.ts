import { expect, it } from "vitest";
import { watchOpenedBy } from "../src/openedBy";

it("tells a key, a context menu and a click apart, until it is stopped", () => {
  const root = { dataset: {} as Record<string, string> };
  const on = new Map<string, (e: unknown) => void>();
  const doc = { documentElement: root, addEventListener: (t: string, f: (e: unknown) => void) => on.set(t, f), removeEventListener: (t: string) => on.delete(t) };
  const stop = watchOpenedBy(doc as unknown as Document);
  on.get("keydown")!({});
  expect(root.dataset.by).toBe("key");
  on.get("pointerdown")!({ button: 0, ctrlKey: false });
  expect(root.dataset.by).toBe("pointer");
  on.get("pointerdown")!({ button: 2, ctrlKey: false });
  expect(root.dataset.by).toBe("menu");
  on.get("pointerdown")!({ button: 0, ctrlKey: true });
  expect(root.dataset.by).toBe("menu");
  stop();
  expect(on.size).toBe(0);
});
