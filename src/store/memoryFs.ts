import type { AppState, BoardFs, Entry, Imported } from "./fs";

/** `size`: bytes of `text`; 0 for a copied URL (not fetched here). Older snapshots have none. */
type Item = { text: string; url?: string; mtimeMs: number; size?: number };
type Snapshot = { files: [string, Item][]; clock: number; state: AppState };
type Store = Pick<Storage, "getItem" | "setItem">;

/** In-memory BoardFs for the browser dev server and tests. */
export function memoryFs(storageKey?: string, storage?: Store): BoardFs {
  const ls: Store | undefined = storageKey
    ? (storage ?? (globalThis as { localStorage?: Store }).localStorage)
    : undefined;
  const files = new Map<string, Item>();
  let clock = 0;
  let state: AppState = {};
  // What `trashBoard` took, by the place it said; gone with the page, like the Trash of a stand-in.
  const trash = new Map<string, [string, Item][]>();
  let trashed = 0;
  const watchers = new Set<(board: string) => void>();
  const tell = (rel: string) => {
    if (!rel.startsWith(".")) queueMicrotask(() => watchers.forEach((w) => w(rel.split("/")[0])));
  };

  if (storageKey && ls) {
    try {
      const raw = ls.getItem(storageKey);
      if (raw) {
        const s = JSON.parse(raw) as Snapshot;
        for (const [k, v] of s.files) files.set(k, v);
        clock = s.clock ?? 0;
        state = s.state ?? {};
      }
    } catch {
      /* corrupt snapshot: start empty */
    }
  }

  const persist = () => {
    if (!storageKey || !ls) return;
    try {
      const s: Snapshot = { files: [...files], clock, state };
      ls.setItem(storageKey, JSON.stringify(s));
    } catch {
      /* quota or unavailable: stay in memory */
    }
  };
  const put = (rel: string, text: string, url?: string) => {
    files.set(rel, { text, url, mtimeMs: ++clock, size: url === undefined ? new TextEncoder().encode(text).length : 0 });
    persist();
    tell(rel);
  };

  return {
    async list(rel) {
      const prefix = rel === "" ? "" : rel.replace(/\/+$/, "") + "/";
      const out = new Map<string, Entry>();
      for (const [path, item] of files) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const slash = rest.indexOf("/");
        const name = slash < 0 ? rest : rest.slice(0, slash);
        const prev = out.get(name);
        out.set(name, {
          name,
          isDir: slash >= 0,
          mtimeMs: Math.max(prev?.mtimeMs ?? 0, item.mtimeMs),
          size: slash >= 0 ? 0 : (item.size ?? 0),
        });
      }
      return [...out.values()];
    },
    async readText(rel) {
      return files.get(rel)?.text ?? null;
    },
    async writeText(rel, text) {
      put(rel, text);
    },
    async swapText(rel, expected, next) {
      const current = files.get(rel)?.text ?? null;
      if (current !== expected) return { ok: false, current };
      if (current !== next) put(rel, next);
      return { ok: true, current: next };
    },
    async copyUrl(url, rel) {
      put(rel, "", url);
    },
    async importBytes(board, name, bytes) {
      const dot = name.lastIndexOf(".");
      const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
      const taken = (n: string) => files.has(`${board}/${n}`) || files.has(`${board}/${n}.md`);
      let file = name;
      for (let i = 2; taken(file); i++) file = `${stem} ${i}${ext}`;
      const buf = new Uint8Array(bytes).buffer;
      const url = URL.createObjectURL(new Blob([buf]));
      files.set(`${board}/${file}`, { text: "", url, mtimeMs: ++clock, size: bytes.length });
      persist();
      tell(board);
      return { file, size: bytes.length } satisfies Imported;
    },
    async makePreview() {
      return false;
    },
    async psdSize() {
      return null;
    },
    async importFile() {
      throw new Error("not in the browser");
    },
    async savePastedImage() {
      throw new Error("not in the browser");
    },
    async readRange(rel, offset, length) {
      const item = files.get(rel);
      if (!item) throw new Error(`not found: ${rel}`);
      const all = item.url ? new Uint8Array(await (await fetch(item.url)).arrayBuffer()) : new TextEncoder().encode(item.text);
      return all.slice(offset, offset + length);
    },
    async rename(from, to) {
      const item = files.get(from);
      if (!item) throw new Error(`not found: ${from}`);
      files.delete(from);
      files.set(to, item);
      persist();
    },
    async renameBoard(from, to) {
      const [a, b] = [`${from}/`, `${to}/`];
      const moving = [...files].filter(([k]) => k.startsWith(a));
      if (moving.length === 0) throw new Error(`not found: ${from}`);
      if (from !== to && [...files.keys()].some((k) => k.startsWith(b))) throw new Error(`already exists: ${to}`);
      for (const [k] of moving) files.delete(k);
      for (const [k, v] of moving) files.set(b + k.slice(a.length), v);
      persist();
    },
    async trashBoard(name) {
      const a = `${name}/`;
      const gone = [...files].filter(([k]) => k.startsWith(a));
      if (gone.length === 0) throw new Error(`not found: ${name}`);
      for (const [k] of gone) files.delete(k);
      const where = `trash/${++trashed}/${name}`;
      trash.set(where, gone.map(([k, v]) => [k.slice(a.length), v]));
      persist();
      return where;
    },
    async untrashBoard(from, name) {
      const held = trash.get(from);
      if (!held) throw new Error("that board is no longer in the Trash");
      const b = `${name}/`;
      if ([...files.keys()].some((k) => k.startsWith(b))) throw new Error(`already exists: ${name}`);
      for (const [k, v] of held) files.set(b + k, v);
      trash.delete(from);
      persist();
    },
    fileUrl: (rel) => files.get(rel)?.url ?? "",
    // The browser has no git.
    history: async () => ({ state: "nogit", repo: null, start: () => Promise.reject(new Error("no git here")), locked: () => Promise.reject(new Error("no git here")) }),
    watch(changed) {
      watchers.add(changed);
      return () => void watchers.delete(changed);
    },
    async readState() {
      return { ...state };
    },
    async writeState(s) {
      state = { ...s };
      persist();
    },
  };
}
