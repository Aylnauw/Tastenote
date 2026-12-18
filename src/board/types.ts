import type { Node } from "@xyflow/react";
import type { ClaudeMark } from "../store/changes";
import type { Pin } from "../store/pins";
import type { VideoInfo } from "../video/mp4";
import type { Hex } from "./model/color";

export type Verdict = "like" | "dislike" | null;

/** Set on items Claude made or changed; saved in board.json next to the item's own data. */
type Marked = { claude?: ClaudeMark };

export type MediaData = Marked & {
  kind: "Video" | "Image" | "PSD" | "AI" | "Audio" | "Link";
  /** Display name: the file name (link: md name without ".md"). */
  name: string;
  /** Original's file name in the board folder; a link's is its md. */
  file: string;
  /** Screen URL, rebuilt from `file` (or `thumb`) on load; never saved. */
  src: string;
  /** Preview image file in the board folder (links). */
  thumb?: string;
  /** Original not found on load; the card stays. */
  missing?: boolean;
  /** A link just pasted or dropped, whose page is still to be pictured; never saved. */
  fetch?: true;
  /** The names of the files saved of this card's page, newest last; read from the folder, never saved. */
  saved?: { pdf?: string; md?: string };
  /** md body, kept as read. */
  note?: string;
  /** The md text as read on load; lets an untouched card write it back byte for byte. Never in board.json. */
  mdText?: string;
  added?: string;
  tw: number;
  ar: number;
  /** Original's size in bytes from the folder listing; never saved. */
  bytes?: number;
  /** Placed this session and not sized yet: takes its media's aspect when the picture first loads; never saved. */
  fit?: true;
  /** Pixel size of the original (image, video, PSD/AI when known), never of a preview; never saved. */
  px?: { w: number; h: number };
  /** A sound file's length in seconds, once its card has read it; never saved. */
  duration?: number;
  /** URL of the original video or sound file for on-card playback; never saved. */
  play?: string;
  /** Frame count and fps read from the original; never saved. */
  video?: VideoInfo;
  /** A dropped file is still being copied into the board folder: a placeholder card; the value is its unique, never-reused copy token. Never saved. */
  copying?: string;
  frame?: string;
  playing?: boolean;
  /** A link shown as its living page instead of a picture; `tw` and `ar` are the page's size. */
  live?: true;
  /** A living video link shown as its site's whole page, not as the video alone. */
  whole?: true;
  /** Shown mirrored left to right (1.1.5); the file is not changed. */
  flip?: true;
  /** Shown in black and white, to judge values (1.1.5); the file is not changed. */
  gray?: true;
  verdict: Verdict;
  reason?: string;
  source?: string;
  /** Steal / Skip pins, from the md; absent when there are none. */
  pins?: Pin[];
};
/** `look`: a sticky note (none), plain text on the canvas, an outlined shape with text, or one large emoji. */
export type MemoLook = "text" | "shape" | "emoji";
/** Sticky color; blue when absent. */
export const MEMO_COLORS = ["yellow", "orange", "red", "pink", "purple", "blue", "teal", "green", "gray"] as const;
export type MemoColor = (typeof MEMO_COLORS)[number];
/** Line and type color for text, shapes and pen strokes; white when absent. */
export type InkColor = "white" | "gray" | "red" | "orange" | "yellow" | "green" | "blue" | "purple";
export const INK_COLORS: InkColor[] = ["white", "gray", "red", "orange", "yellow", "green", "blue", "purple"];
/** Line weight of a shape's border or a pen stroke; medium when absent. */
export type StrokeWidth = "thin" | "medium" | "thick";
export const STROKE_WIDTHS: StrokeWidth[] = ["thin", "medium", "thick"];
/** How an arrow runs between its cards; curved when absent. */
export type ArrowPath = "elbow" | "curved" | "straight";
export const ARROW_PATHS: ArrowPath[] = ["curved", "elbow", "straight"];
/** An arrow's line; solid when absent. */
export type ArrowDash = "solid" | "dashed" | "dotted";
export const ARROW_DASHES: ArrowDash[] = ["solid", "dashed", "dotted"];
/** An arrow's whole look, defaults included. Its line is thin when `weight` is absent. */
export type ArrowLook = { path: ArrowPath; color: InkColor | Hex; weight: StrokeWidth; dash: ArrowDash };
/** An arrow's look as stored: defaults are left out. */
export type ArrowStyle = Partial<ArrowLook>;
/** Type size of a text item; medium when absent. */
export type TextSize = "small" | "medium" | "large" | "xlarge";
export const TEXT_SIZES: TextSize[] = ["small", "medium", "large", "xlarge"];
/** The outline of a shape (1.1.5); a rounded box when absent. */
export type ShapeForm = "rect" | "ellipse" | "diamond" | "triangle" | "hexagon" | "star" | "arrow" | "bubble";
export const SHAPE_FORMS: ShapeForm[] = ["rect", "ellipse", "diamond", "triangle", "hexagon", "star", "arrow", "bubble"];
/** Inside a shape: empty when absent, a light tint of its color, or its color in full. */
export type ShapeFill = "none" | "tint" | "solid";
export const SHAPE_FILLS: ShapeFill[] = ["none", "tint", "solid"];
/** Where the words of a note, text or shape line up; their look's own when absent. */
export type TextAlign = "left" | "center" | "right";
export const TEXT_ALIGNS: TextAlign[] = ["left", "center", "right"];
/** Typeface; the app's sans when absent. */
export type TextFont = "sans" | "serif" | "mono" | "hand";
export const TEXT_FONTS: TextFont[] = ["sans", "serif", "mono", "hand"];
/** Style fields as stored: defaults are left out. */
export type ItemStyle = {
  ink?: Exclude<InkColor, "white"> | Hex;
  width?: Exclude<StrokeWidth, "medium">;
  size?: Exclude<TextSize, "medium">;
  form?: Exclude<ShapeForm, "rect">;
  fill?: Exclude<ShapeFill, "none">;
  bold?: true;
  italic?: true;
  under?: true;
  align?: TextAlign;
  font?: Exclude<TextFont, "sans">;
};
export type StyleKey = keyof ItemStyle;
/** The style fields each kind of item keeps. */
export const STYLE_KEYS: Record<"note" | "text" | "shape" | "ink", StyleKey[]> = {
  note: ["size", "bold", "italic", "under", "align", "font"],
  text: ["ink", "size", "bold", "italic", "under", "align", "font"],
  shape: ["ink", "width", "size", "form", "fill", "bold", "italic", "under", "align", "font"],
  ink: ["ink", "width"],
};
export type MemoData = { text: string; author: string; look?: MemoLook; color?: Exclude<MemoColor, "blue"> | Hex; fresh?: true } & ItemStyle & Marked;
/** The style keys of a memo of this look; an emoji keeps none. */
export const styleKeysOf = (look: MemoLook | undefined): StyleKey[] => (look === "emoji" ? [] : STYLE_KEYS[look ?? "note"]);
export type FrameData = { title: string } & Marked;
/** A pen stroke: points as x,y pairs inside a vw×vh box at the node's position; the node's size scales it. */
export type InkData = { points: number[]; vw: number; vh: number } & Pick<ItemStyle, "ink" | "width"> & Marked;
/** A page of the wiki, by its path there ("wiki/projects/x.md"). Its words are read from the file, never kept here. */
export type PageData = { page: string } & Marked;
export type Reply = { id: string; author: string; text: string; at: string };
/** A thread: its first message and what was said after. `at` is missing on comments from before threads. */
export type CommentData = { author: string; text: string; at?: string; replies?: Reply[]; resolved?: true; fresh?: true } & Marked;

export type BoardNode =
  | Node<MediaData, "media">
  | Node<MemoData, "memo">
  | Node<FrameData, "frame">
  | Node<CommentData, "comment">
  | Node<InkData, "ink">
  | Node<PageData, "page">;

export type BoardRef = { id: string; name: string; thumb: string | null };
/**
 * Something waiting to go on the canvas. `file`: the board-folder file name ("board"), or the
 * iCloud inbox id ("icloud"). `name` is what the UI shows; `src` "" when there is no picture.
 */
export type InboxItem = { file: string; name: string; src: string; tw: number; ar: number; from: "icloud" | "board"; kind: MediaData["kind"] };
