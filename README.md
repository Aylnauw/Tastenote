# Tastenote

A macOS app for collecting motion-design references on an infinite canvas. You pin what to take from each reference, or avoid, on the spot or the video frame, in a few words. Claude can then read the boards and work on them through a local MCP server.

![A Tastenote board: videos, pictures, a link and a note on a dotted canvas. One video is selected, and the panel on the right shows the pin that says what to take from it.](docs/images/board.png)

- **Cards:** videos (with frame scrubbing), sound, images, PSD and AI files (previewed through Quick Look), links, sticky notes, text, shapes, pen strokes and comments, joined with arrows and grouped in frames.
- **Video view:** double-click a video card, or press Video view, to watch it large. Step one frame with `,` and `.` (ten with ⇧), play at 0.25×, 0.5×, 1× or 2×, loop it, set a range to loop with `[` and `]`, and turn its sound on. The card's pins sit on the timeline. Speed, loop and sound are also in the right panel, and last until you quit.
- **Shapes and text:** eight shape forms (rectangle, ellipse, diamond, triangle, hexagon, star, arrow, speech bubble) with no fill, a tint or a solid fill. Notes, text and shapes take a text size up to XL, bold, italic, underline, alignment and a sans, serif, mono or hand font.
- **Colors:** every color row takes any color by the color picker or a hex code. Colors you add stay in a palette shared by all rows (right-click one to remove it), and "Take colors into the palette" adds a picture's main colors.
- **Properties:** the right panel places and sizes an item by number, locks it so it cannot be moved, resized or deleted, aligns and spreads several items, and flips a picture or video or shows it in black and white.
- **Export:** right-click a card for Show in Finder, or Export as… to save its file anywhere as it is or converted: pictures to PNG, JPEG or TIFF, video to MP4, MOV, GIF or its sound, sound to MP3, M4A or WAV. Video and sound conversion uses your own ffmpeg.
- **Web pages:** a link you add opens on the board as the page itself: scroll it, type in it, drag its corner to resize it, set it to a phone, pad or PC size in the right panel, or fill the window with it. A YouTube, Shorts, Vimeo, TikTok or Instagram reel link shows only its video; the right panel switches it to the whole page. Drag a link out of it to open that page beside it, joined with an arrow. Double-click a page's name to browse it in the side panel, where each page you open becomes a card too (⋯ turns that off), and save one as PDF and as text. Links from before stay pictures of their page until you turn on "Live web preview" in the right panel. At most ten pages run at once; the others wait as pictures.
- **Logins:** sign in on the page itself, or choose Tastenote → Import Logins from Chrome… and pick the sites. Their cookies are copied once into Tastenote's own storage on this Mac. Passwords are not read, and Chrome is not changed. "Clear browsing data…" in the side panel's ⋯ menu signs you out of every site.
- **Save media:** save the video or the sound of a web page onto the board, as mp4, mov, mp3, m4a, wav or the original format. It uses your own [yt-dlp](https://github.com/yt-dlp/yt-dlp) and ffmpeg (`brew install yt-dlp ffmpeg`); Tastenote does not bundle, install or update them. No DRM, no paywalls, no sign-ins, no browser cookies. **Following each site's terms and the rights in what you save is your responsibility.** Some sites, YouTube among them, forbid downloading without permission.
- **Sound:** mp3, m4a, wav, aac, aiff and flac files, your own or saved ones, are cards you can play.
- **Steal / Skip pins:** pick the Pin tool (I), click a spot of a picture or a video frame, say what to take or avoid, press Enter. A card can hold many, or one for the whole card.
- **Inbox:** files dropped into the iCloud Drive folder `Tastenote Inbox` show up on the canvas, ready to place. Inbox in the left panel lists them: click one to place it, or use its menu to place all, show a file in Finder or move it to the Trash. [docs/ios-shortcut.md](docs/ios-shortcut.md) builds an iPhone share-sheet shortcut that sends there (written in Korean).
- **Plain files:** everything is saved under `~/Assets/References/<board>/`. The original files stay as they are. Each one gets a `.md` beside it with its pins and source, and the board layout goes in `board.json`.
- **Comments:** threads on a card or a spot. You and Claude can both answer; only you resolve.
- **History:** turn it on from the History button to see who changed a board and when, look at an older version, and restore the board or one item. It is a local git repository in your references folder that holds text and layout only, and is never pushed. It needs git (Xcode Command Line Tools or Homebrew).
- **Pages:** the Pages tab opens a Knowledge Wiki at `~/Documents/Knowledge Wiki` where it is: read, write, search and link its markdown pages, rename one with its links, and drag a page onto a board as a card. Other programs may edit the same files; changes are merged line by line. Versions come from the folder's own git repository.
- **Writing:** lists go on with Enter, Tab moves an item, a task is ticked by a click or ⌘L, ⌘B and ⌘I mark words, and an address pasted over words makes a link. ⌘F finds in the page. `[[Page#Heading]]` leads to a heading, resting the pointer on a link shows the start of its page, and the right panel has the outline, the links both ways and the pages that name this one without a link. A page can be moved to another folder or to the Trash, with Undo.
- **Boards and pages together:** a page can stand beside the board. Drag a card onto it, use "Add to page…", or type `![` to put a card of any board in the text, with its picture and its pins; in the file it is `![name](tastenote://Board/file)`. A click on it goes to the card on its board. A card lists the pages that show it, the graph draws those lines, and renaming a board keeps them. "Write up as page…" makes a page of a whole board or of one frame.
- **Ideas:** the third list on the left, ⇧⌘I from anywhere. Ideas are tasks on one page of the wiki (`wiki/me/Ideas.md`, made with the first one); each can be ticked, edited, removed with Undo, put on the board as a memo or made a page.
- **Connections:** join a page, board, card or idea to another with "Connect…" in its panel. Links are plain text in the wiki: on a page's `Related:` line or at the end of an idea. Each can be removed, with Undo.
- **Graph:** boards, pages, cards and ideas and the lines between them. Press a dot to see what it is joined to, press it twice to open it, drag from its + to join it to another. Press a line to read where the link is written and to remove it. "Near" keeps what is within two steps.
- **Search:** ⌘K finds cards of every board, ideas, boards and pages. ⌘/ lists the keyboard shortcuts.
- **Transcripts and stills:** make a timed transcript of a video or sound in English or Korean (on this Mac, macOS 26 or later), read it beside the board, jump by its lines, search and copy it. Save the frame on screen as a picture card joined to its video.
- **Find by look:** from a picture card, list the others that look like it, or find pictures by color, over all boards.
- **MCP:** a local stdio server. Claude reads boards with `list_boards`, `get_board`, `get_reference`, `search_references`, `get_taste`, `get_comments`, `get_history`, `get_transcript` and `find_by_look`, and works on them with `create_board`, `add_items`, `update_items`, `remove_items`, `add_comment`, `reply_comment`, `make_transcript`, `save_frame` and `undo_change`. In the wiki it has `list_pages`, `get_page`, `search_pages`, `create_page` and `edit_page`. Its changes show in the open board at once and can be undone; it reads your pins with a picture of the pinned spot but never makes or changes them, and never changes your files or the words in your comments. The app's MCP button gives you the line to paste into Claude Code or Claude Desktop.

## Install

Download the `.dmg` from [Releases](../../releases). It is built for Apple silicon.

The app is not signed with an Apple Developer ID. On first launch, macOS says it could not verify the app. To open it:

1. Choose Done, not Move to Trash.
2. In System Settings → Privacy & Security, scroll down and choose Open Anyway next to Tastenote.

The MCP server runs on Node.js, which must be installed separately.

## Build from source

Requirements: macOS, Node.js, Rust (stable), the Xcode Command Line Tools (the server's picture helper is compiled with `swiftc`) and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run build:mcp
npm run tauri dev      # run
npm run tauri build    # .app and .dmg in src-tauri/target/release/bundle/
npm test               # unit tests
```

## Keys on the board

| Action | Keys |
| --- | --- |
| Move the board | two-finger scroll, Space+drag, or the Hand tool (H) |
| Zoom | pinch, or ⌘+scroll |
| Select with a box | drag on empty canvas (three-finger drag on a trackpad) |
| Undo, redo | ⌘Z, ⇧⌘Z |
| Duplicate | ⌘D |
| Pin (Steal or Skip) | I, then click a spot; Enter with a card selected pins the whole card |
| Search | ⌘K |
| Frame the selection | ⌥⌘G |
| Paste, select all, zoom to fit | right-click empty canvas |
| Tidy up the selection | right-click it, or its ⋯ menu |
| Video view | double-click a video card; in it `,` `.` one frame (⇧ ten), Space play, `-` `=` speed, `L` loop, `[` `]` range, `\` clear the range, `M` sound, Esc close |

## Contributing

Bug reports, fixes and ideas are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up, test and find your way around the code. Report security problems as [SECURITY.md](SECURITY.md) says, not in a public issue.

## Licence

[MIT](LICENSE). The packages Tastenote is made with keep their own licences, listed in [THIRD_PARTY_LICENCES.txt](THIRD_PARTY_LICENCES.txt).
