// Writes the app's icons from Phosphor (MIT), so only the ones in use ship: src/board/iconPaths.ts and src/iconMasks.css.
// Add a line to ICONS, then: node scripts/phosphor-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The app's name for an icon: Phosphor's. */
const ICONS = {
  select: "cursor", hand: "hand", text: "text-t", frame: "frame-corners", memo: "note", pen: "pencil-simple", connector: "flow-arrow", shape: "square", emoji: "smiley",
  close: "x", send: "arrow-up", clock: "clock-counter-clockwise", comment: "chat-teardrop", sidebar: "sidebar-simple", back: "caret-left", fwd: "caret-right", share: "export", mcp: "plug",
  plus: "plus", minus: "minus", search: "magnifying-glass", check: "check", chev: "caret-down", chevUp: "caret-up", caretR: "caret-right", down: "download-simple", more: "dots-three", crop: "crop",
  graph: "graph", similar: "images-square", full: "corners-out", beside: "square-split-horizontal", idea: "lightbulb", lines: "text-align-left", copy: "copy", grab: "camera", link: "link",
  inbox: "tray", pin: "push-pin", trash: "trash", video: "film-strip", audio: "waveform", image: "image", file: "file-text", folder: "folder", lock: "lock-simple",
  reload: "arrow-clockwise", out: "arrow-square-out", camera: "camera", screen: "monitor", board: "squares-four", play: "play", pause: "pause",
  bold: "text-b", italic: "text-italic", under: "text-underline", alignC: "text-align-center", alignR: "text-align-right", unlock: "lock-simple-open",
  edgeL: "align-left", edgeC: "align-center-horizontal", edgeR: "align-right", edgeT: "align-top", edgeM: "align-center-vertical", edgeB: "align-bottom",
  spreadX: "arrows-out-line-horizontal", spreadY: "arrows-out-line-vertical", flip: "flip-horizontal", gray: "drop-half", speed: "gauge", loop: "repeat",
  sound: "speaker-high", mute: "speaker-slash", stepBack: "skip-back", stepFwd: "skip-forward",
};
/** Drawn by the stylesheet as masks, in the editor's lists. */
const MASKS = ["file", "lines", "plus", "image", "link", "video", "audio"];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const path = (name, weight) => {
  const svg = readFileSync(join(root, `node_modules/@phosphor-icons/core/assets/${weight}/${name}${weight === "regular" ? "" : `-${weight}`}.svg`), "utf8");
  const ds = [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  if (ds.length === 0 || !svg.includes('viewBox="0 0 256 256"')) throw new Error(`cannot read ${name} ${weight}`);
  return ds.join("");
};

const rows = Object.entries(ICONS).map(([own, name]) => `  ${own}: {\n    regular: "${path(name, "regular")}",\n    fill: "${path(name, "fill")}",\n  },`);
writeFileSync(join(root, "src/board/iconPaths.ts"), `// Written by scripts/phosphor-icons.mjs from Phosphor Icons (MIT, https://phosphoricons.com). Do not edit by hand.\nexport const PATHS = {\n${rows.join("\n")}\n} as const;\n`);
const mask = (own) => `  --icon-${own}: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Cpath d='${path(ICONS[own], "regular")}'/%3E%3C/svg%3E");`;
writeFileSync(join(root, "src/iconMasks.css"), `/* Written by scripts/phosphor-icons.mjs from Phosphor Icons (MIT). Do not edit by hand. */\n:root {\n${MASKS.map(mask).join("\n")}\n}\n`);
