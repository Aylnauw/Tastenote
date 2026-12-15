import { linksIn, nameKey, openPageName, pageName } from "../store/wiki";

export type TreeNode = { kind: "page"; path: string; name: string } | { kind: "folder"; key: string; name: string; count: number; children: TreeNode[] };

type Dir = { dirs: Map<string, Dir>; pages: string[] };

/**
 * The page list: `pages` is the index and what is under wiki/, in the order `_index.md` names them
 * (what it leaves out comes after, by name); `readOnly` is log, history and sources.
 */
export function buildTree(paths: string[], index: string): { pages: TreeNode[]; readOnly: TreeNode[] } {
  const rank = new Map<string, number>();
  for (const l of linksIn(index)) if (!rank.has(nameKey(l.target))) rank.set(nameKey(l.target), rank.size);
  const rankOf = (path: string) => rank.get(nameKey(pageName(path))) ?? Infinity;
  const root: Dir = { dirs: new Map(), pages: [] };
  for (const path of paths) {
    const parts = path.split("/");
    let at = root;
    for (const part of parts.slice(0, -1)) {
      let next = at.dirs.get(part);
      if (!next) at.dirs.set(part, (next = { dirs: new Map(), pages: [] }));
      at = next;
    }
    at.pages.push(path);
  }
  const page = (path: string): TreeNode => ({ kind: "page", path, name: openPageName(path) });
  const by = <T>(rankIt: (v: T) => number, name: (v: T) => string) => (a: T, b: T) => {
    const [x, y] = [rankIt(a), rankIt(b)];
    return x !== y ? (x < y ? -1 : 1) : name(a).localeCompare(name(b));
  };
  const first = (d: Dir): number => Math.min(Infinity, ...d.pages.map(rankOf), ...[...d.dirs.values()].map(first));
  const folder = (name: string, key: string, d: Dir, ordered: boolean): TreeNode => {
    const children = list(d, key, ordered);
    return { kind: "folder", key, name, count: children.reduce((n, c) => n + (c.kind === "page" ? 1 : c.count), 0), children };
  };
  const list = (d: Dir, key: string, ordered: boolean): TreeNode[] => [
    ...[...d.dirs].sort(by(([, x]) => (ordered ? first(x) : Infinity), ([n]) => n)).map(([n, x]) => folder(n, `${key}/${n}`, x, ordered)),
    ...d.pages.sort(by((p) => (ordered ? rankOf(p) : Infinity), pageName)).map(page),
  ];
  const wiki = root.dirs.get("wiki");
  return {
    pages: [...root.pages.filter((p) => p === "_index.md").map(page), ...(wiki ? list(wiki, "wiki", true) : [])],
    readOnly: [...root.pages.filter((p) => p === "log.md").map(page), ...["history", "sources"].flatMap((n) => (root.dirs.has(n) ? [folder(n, n, root.dirs.get(n)!, false)] : []))],
  };
}
