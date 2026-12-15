import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { nodeWiki } from "./nodeWiki";

// On 2026-12-15 a copied references folder still named the real wiki, and a browser test wrote to it.
it("the test server never uses a wiki that only a copied setting names", async () => {
  const refs = await mkdtemp(join(tmpdir(), "refs-"));
  const [real, copy] = [join(refs, "real"), join(refs, "copy")];
  for (const d of [real, copy, join(refs, ".wiki")]) await mkdir(d);
  await writeFile(join(real, "_index.md"), "real");
  await writeFile(join(copy, "_index.md"), "copy");
  await writeFile(join(refs, ".wiki", "root"), `${await realpath(real)}\n`);
  const fs = nodeWiki(refs, copy);
  expect((await fs.state()).root).toBeNull();
  await expect(fs.read("_index.md")).rejects.toThrow(/not open/);
  await expect(nodeWiki(refs).read("_index.md")).rejects.toThrow(/not open/);
  await fs.open();
  expect(await fs.read("_index.md")).toBe("copy");
});
