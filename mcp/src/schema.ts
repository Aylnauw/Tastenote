import { z } from "zod";
import { accessOf } from "../../src/store/wiki.js";
import { MEMO_COLORS, SHAPE_FILLS, SHAPE_FORMS } from "../../src/board/types.js";

// What the write tools take. Strict: an unknown key (verdict, reason, a comment) is an error, never ignored.

export const MAX_ITEMS = 200;
/** What the history calls a change, in Claude's words. */
export const message = z.string().min(1).max(200).optional().describe("A short line for the history saying what this change does; written from the change when omitted");
const MAX_TEXT = 5000;
const coord = z.number().min(-1e6).max(1e6);
const side = z.number().min(32).max(8000);
const id = z.string().min(1).max(200);
const words = z.string().max(MAX_TEXT);
export const isWebUrl = (s: string) => {
  try {
    return ["http:", "https:"].includes(new URL(s).protocol);
  } catch {
    return false;
  }
};
/** A comment's text and where a new one goes. */
export const said = words.min(1).describe("Plain text, in the language the user writes in");
export const spot = z.strictObject({ x: coord, y: coord });
const url = z.string().max(2000).refine(isWebUrl, "an http or https address");
const INKS = ["white", "gray", "red", "orange", "yellow", "green", "blue", "purple"] as const;
const LINES = ["thin", "medium", "thick"] as const;
/** A custom color, "#RRGGBB" (stored upper case). */
const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/).transform((s) => s.toUpperCase() as `#${string}`);
const SIZES = ["small", "medium", "large"] as const;

const ref = { ref: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional().describe("A name for this item, so later items of the same call can point at it") };
const place = {
  ...ref,
  x: coord.optional().describe("Left edge on the canvas, in px. Give x and y together, or neither"),
  y: coord.optional().describe("Top edge on the canvas, in px"),
  beside: id.optional().describe("Id or ref of the item to put this next to"),
  side: z.enum(["right", "left", "above", "below"]).optional().describe("Which side of `beside`; right if omitted"),
  frame: id.optional().describe("Id or ref of the frame to put this in"),
};
const note = z.strictObject({ type: z.literal("note"), text: words.min(1), color: z.union([z.enum(MEMO_COLORS), hex]).optional().describe(`${MEMO_COLORS.join(", ")} or "#RRGGBB"`), w: side.optional(), h: side.optional(), ...place }).describe("A sticky note");
const text = z.strictObject({ type: z.literal("text"), text: words.min(1), color: z.union([z.enum(INKS), hex]).optional(), size: z.enum(SIZES).optional(), w: side.optional(), h: side.optional(), ...place }).describe("Plain text on the canvas, such as a heading");
const shape = z.strictObject({ type: z.literal("shape"), text: words, color: z.union([z.enum(INKS), hex]).optional(), form: z.enum(SHAPE_FORMS).optional().describe("Outline; rect (a rounded box) if omitted"), fill: z.enum(SHAPE_FILLS).optional().describe("none if omitted; tint is a light wash of its color"), line: z.enum(LINES).optional(), w: side.optional(), h: side.optional(), ...place }).describe("An outlined box with text");
const frame = z.strictObject({ type: z.literal("frame"), title: z.string().min(1).max(200), w: side.optional(), h: side.optional(), ...place }).describe("A titled area that holds other items. Without w and h it grows around the items of this call that name it as their `frame`");
const link = z.strictObject({ type: z.literal("link"), url, ...place }).describe("A card for a web address");
const file = z.strictObject({ type: z.literal("file"), path: z.string().min(1).max(4096).describe("Absolute path of an image, video, sound, PSD or AI file on this Mac; it is copied into the board, the original stays"), source: url.optional().describe("Web address it came from"), ...place }).describe("A card for a file");
const page = z.strictObject({ type: z.literal("page"), page: z.string().min(1).max(500).refine((p) => accessOf(p) !== "hidden", "a page's path, as list_pages gives it"), ...place }).describe("A card of a wiki page; it shows the page's title and summary, and its text stays in the page");
const arrow = z.strictObject({ type: z.literal("arrow"), from: id.describe("Id or ref"), to: id.describe("Id or ref"), ...ref }).describe("An arrow from one item to another");

export const addItem = z.discriminatedUnion("type", [note, text, shape, frame, link, file, page, arrow]).superRefine((it, c) => {
  if (it.type === "arrow") return;
  if ((it.x === undefined) !== (it.y === undefined)) c.addIssue({ code: "custom", message: "give x and y together, or neither" });
  if (it.x !== undefined && it.beside !== undefined) c.addIssue({ code: "custom", message: "give x and y, or beside, not both" });
  if (it.side !== undefined && it.beside === undefined) c.addIssue({ code: "custom", message: "side needs beside" });
});
export type AddItem = z.infer<typeof addItem>;

export const updateItem = z.strictObject({
  id: id.describe("Item id from get_board"),
  text: words.min(1).optional().describe("New text of a note, text or shape"),
  title: z.string().min(1).max(200).optional().describe("New title of a frame"),
  x: coord.optional().describe("New left edge on the canvas"),
  y: coord.optional().describe("New top edge on the canvas"),
  w: side.optional(),
  h: side.optional().describe("Not for a card: its height follows from w"),
  color: z.union([z.enum([...INKS, "pink", "teal"]), hex]).optional().describe(`A note takes ${MEMO_COLORS.join(", ")}; anything else takes ${INKS.join(", ")}; any item takes "#RRGGBB"`),
  textSize: z.enum(SIZES).optional(),
  line: z.enum(LINES).optional().describe("Line weight of a shape or pen stroke"),
  frame: id.nullable().optional().describe("Frame id to move it into; null takes it out of its frame"),
}).refine((v) => Object.keys(v).length > 1, "nothing to change");
export type UpdateItem = z.infer<typeof updateItem>;
