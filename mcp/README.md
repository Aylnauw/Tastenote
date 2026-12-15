# tastenote-mcp

Stdio MCP server for the References folder: nine tools that read boards and nine that write them, and five for the user's Knowledge Wiki (three that read, two that write). Build it with `npm run build:mcp` (repo root).

Media: `get_transcript`, `make_transcript` and `save_frame` work on a video or sound card with the Swift helpers beside the server (`tastenote-speech`, `tastenote-frame`); `find_by_look` searches pictures by color or likeness (`tastenote-look`, cache in `<board>/.thumbs/looks.json`). Nothing here can download a speech language: only the app, on the user's press.

Writing (`src/write.ts`): every call is one change, made under the board's lock (`src/lock.ts`, the same file and rules as the app's `src-tauri/src/lock.rs`). Its record goes to `<board>/.changes/<id>.json`, so the app and `undo_change` can take it back. A call that fails changes nothing.

History (`src/git.ts`): when the user has turned it on in the app, each call commits what the user changed first, then its own change as Claude. The server never turns it on, and without git everything else works. `TASTENOTE_GIT` names another git binary.

Wiki (`src/wiki.ts`, `src/wikiFiles.ts`, `src/wikiGit.ts`): the folder is the one the user opened in the app, named in `<references>/.wiki/root`; until then the tools say it is not open. Only `wiki/**/*.md` is written, and one line of `_index.md` for a new page. `sources/`, `history/` and `log.md` are read-only, the rest is hidden, no link is followed, and no tool renames or deletes a page. The rules are in `src/store/wiki.ts`, the same for the app and, in Rust, `src-tauri/src/wiki.rs`. Change records, the lock and what is not committed yet live in `<references>/.wiki/`, never in the wiki. Commits go into the wiki's own git repository: only files Tastenote wrote, and only when they had no other changes.

On a fresh clone run `npm run build:mcp` before `cargo test` in `src-tauri`: the app bundles `mcp/dist/tastenote-mcp.js`, which is gitignored. `npm run tauri dev` builds it for you when it is missing.
