import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { markSeen, readSeen } from "../src/store/seen";
import { nodeFs } from "./nodeFs";

it("what the user has read is kept beside the board, and never brings a board back", async () => {
  const root = await mkdtemp(join(tmpdir(), "tastenote-seen-"));
  const fs = nodeFs(root);
  await mkdir(join(root, "A"));
  expect(await readSeen(fs, "A")).toEqual({});
  await markSeen(fs, "A", "c1", "r-1", new Set(["c1", "c2"]));
  await markSeen(fs, "A", "c2", "", new Set(["c1", "c2"]));
  expect(await readSeen(fs, "A")).toEqual({ c1: "r-1", c2: "" });
  await markSeen(fs, "A", "c2", "r-9", new Set(["c2"]));
  expect(JSON.parse(await readFile(join(root, "A", ".seen.json"), "utf8"))).toEqual({ c2: "r-9" });
  await writeFile(join(root, "A", ".seen.json"), "{broken");
  expect(await readSeen(fs, "A")).toEqual({});
  await rm(join(root, "A"), { recursive: true });
  await expect(markSeen(fs, "A", "c1", "r-1", new Set(["c1"]))).rejects.toThrow();
  expect(await readdir(root)).toEqual([]);
  await rm(root, { recursive: true });
});
