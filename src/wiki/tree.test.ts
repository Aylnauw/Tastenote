import { expect, it } from "vitest";
import { buildTree, type TreeNode } from "./tree";

const flat = (ns: TreeNode[], d = 0): string[] => ns.flatMap((n) => (n.kind === "page" ? [`${" ".repeat(d)}${n.name}`] : [`${" ".repeat(d)}${n.name}/ ${n.count}`, ...flat(n.children, d + 1)]));

it("shows the index, then wiki folders and pages in the index's order, then the read-only places", () => {
  const paths = ["_index.md", "history/2026-12-01.md", "history/archive/a.md", "log.md", "sources/o/s.md", "wiki/design/z.md", "wiki/design/b.md", "wiki/me/about.md", "wiki/loose.md"];
  const index = "## Me (`wiki/me/`)\n- [[about]]: x\n## Design (`wiki/design/`)\n- [[z]]: x\n";
  const tree = buildTree(paths, index);
  expect(flat(tree.pages)).toEqual(["Index", "me/ 1", " about", "design/ 2", " z", " b", "loose"]);
  expect(flat(tree.readOnly)).toEqual(["Log", "history/ 2", " archive/ 1", "  a", " 2026-12-01", "sources/ 1", " o/ 1", "  s"]);
});
