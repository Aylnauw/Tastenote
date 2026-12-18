import { expect, it } from "vitest";
import { PATHS } from "./iconPaths";

it("has a regular and a fill drawing of every icon, each its own", () => {
  const names = Object.keys(PATHS) as (keyof typeof PATHS)[];
  expect(names.length).toBeGreaterThan(40);
  for (const n of names) {
    for (const w of ["regular", "fill"] as const) expect(PATHS[n][w], `${n} ${w}`).toMatch(/^M[\d.,\-a-zA-Z ]{20,}$/);
  }
  const twins = names.filter((n, i) => names.findIndex((m) => PATHS[m].regular === PATHS[n].regular) !== i);
  expect(twins).toEqual(["caretR", "camera"]); // Forward and a closed row; a frame of a video and a picture of a page
});
