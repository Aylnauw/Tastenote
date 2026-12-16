# Contributing to Tastenote

Bug reports, fixes and ideas are welcome. For anything bigger than a small fix, please open an issue first, so nobody builds something that does not fit.

## Set up

You need an Apple silicon or Intel Mac, Node.js, Rust (stable), the Xcode Command Line Tools and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/). Releases are built and tried on Apple silicon only.

```bash
npm install
npm run build:mcp
npm run tauri dev
```

**Development builds use your real files.** Like the released app, they open `~/Assets/References` and `~/Documents/Knowledge Wiki`. To work on other folders, set these first:

| Variable | What it replaces |
| --- | --- |
| `TASTENOTE_REFS_DIR` | `~/Assets/References` |
| `TASTENOTE_WIKI_DIR` | `~/Documents/Knowledge Wiki` |
| `TASTENOTE_INBOX` | the `Tastenote Inbox` folder in iCloud Drive |

The boards folder remembers which wiki was opened. A copy of your boards still points at your real wiki, so do not open Pages there unless you mean to.

Pictures only load from `~/Assets/References`, so cards are gray when the boards are somewhere else.

`npm run dev` opens the board in a browser with made-up cards kept in memory. It is the quickest way to work on how something looks. Files, web pages, downloads and transcripts need the app. The pictures of the example board are not in the repository, so those cards are gray.

The built app uses port 14523. Quit an installed Tastenote before you open a build of your own, or the build shows the installed app's interface.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/board` | the canvas, cards, pins and panels |
| `src/store` | reading, saving and merging boards |
| `src/wiki`, `src/graph` | pages, ideas and the graph |
| `src/media`, `src/web`, `src/speech`, `src/look`, `src/video`, `src/audio` | one feature each |
| `src-tauri/src` | the Mac side, in Rust: files, locks, history, web views |
| `mcp/src` | the MCP server Claude talks to |
| `tests` | tests that use real folders in a temporary place |

Some comments in the code are in Korean. New ones should be in English.

## Test

```bash
npx tsc --noEmit
npm test
(cd mcp && npm test)
(cd src-tauri && cargo test)
```

Please add a test for a bug you fix. It should fail without the fix.

## Rules of the app

- Never lose what the user wrote. Other programs and Claude edit the same files, so saves merge and take a lock.
- The user's original files are never changed.
- Claude cannot make, change or delete pins.
- Nothing is sent anywhere unless the user asks for it. The exceptions are the links on a board: opening it loads the pages that live on it, and the page of a link card without a picture is loaded once per run for its picture and title.

## Pull requests

Keep one change per pull request, say what it does and how you checked it, and add a screenshot if it changes how something looks. Your contribution is released under the [MIT licence](LICENSE).
