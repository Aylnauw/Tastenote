import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppState, BoardFs, Entry, Imported } from "./fs";
import type { Repo, Staged } from "./history";

/** The history's git, done by src-tauri/src/history.rs. The app only ever commits as the user. */
const repo: Repo = {
  stage: () => invoke<Staged[]>("history_stage"),
  show: (rev, path) => invoke<string | null>("history_show", { rev, path }),
  files: (rev, dir) => invoke<[string, string][]>("history_files", { rev, dir }),
  commit: (paths, message) => invoke<string | null>("history_commit", { paths, message }),
  log: () => invoke<string>("history_log"),
};

export function tauriFs(root: string): BoardFs {
  return {
    list: (rel) => invoke<Entry[]>("list_dir", { rel }),
    readText: (rel) => invoke<string | null>("read_text", { rel }),
    writeText: (rel, text) => invoke<void>("write_text", { rel, text }),
    swapText: (rel, expected, next) => invoke<{ ok: boolean; current: string | null }>("swap_text", { rel, expected, next }),
    async copyUrl(url, rel) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`fetch ${url}: ${res.status}`);
      const bytes = Array.from(new Uint8Array(await res.arrayBuffer()));
      await invoke<void>("write_bytes", { rel, bytes });
    },
    importFile: (board, path) => invoke<Imported>("import_file", { board, path }),
    importBytes: (board, name, bytes) => invoke<Imported>("import_bytes", { board, name, bytes: Array.from(bytes) }),
    savePastedImage: (board, which) => invoke<Imported>("save_pasteboard_image", { board, which }),
    makePreview: (board, file) => invoke<boolean>("make_preview", { board, file }),
    psdSize: (board, file) => invoke<[number, number] | null>("psd_size", { board, file }),
    async readRange(rel, offset, length) {
      return new Uint8Array(await invoke<number[]>("read_range", { rel, offset, length }));
    },
    rename: (from, to) => invoke<void>("rename_path", { from, to }),
    renameBoard: (from, to) => invoke<void>("rename_board", { from, to }),
    trashBoard: (name) => invoke<string>("trash_board", { name }),
    untrashBoard: (from, name) => invoke<void>("untrash_board", { from, name }),
    fileUrl: (rel) => convertFileSrc(`${root}/${rel}`),
    watch(changed) {
      const stop = listen<string>("board-changed", (e) => changed(e.payload));
      stop.catch((e: unknown) => console.error("not watching the boards", e));
      return () => void stop.then((f) => f(), () => {});
    },
    async readState() {
      try {
        const text = await invoke<string | null>("app_state_read");
        const v = text ? JSON.parse(text) : {};
        return v && typeof v === "object" && !Array.isArray(v) ? (v as AppState) : {};
      } catch {
        return {};
      }
    },
    writeState: (s) => invoke<void>("app_state_write", { text: JSON.stringify(s) }),
    async history() {
      const { git, on, other } = await invoke<{ git: boolean; on: boolean; other: boolean }>("history_state");
      return {
        state: on ? "on" : !git ? "nogit" : other ? "other" : "off",
        start: () => invoke<void>("history_start"),
        repo: on ? repo : null,
        async locked(f) {
          const token = await invoke<number>("history_lock");
          try {
            return await f(repo);
          } finally {
            await invoke<void>("history_unlock", { token });
          }
        },
      };
    },
  };
}
