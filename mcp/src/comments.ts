import { randomBytes } from "node:crypto";
import { makeComment } from "../../src/board/model/edit.js";
import { reparent } from "../../src/board/model/frames.js";
import { nodeRect } from "../../src/board/model/rects.js";
import { addReply, CLAUDE, messagesOf } from "../../src/board/model/thread.js";
import type { BoardNode, CommentData } from "../../src/board/types.js";
import type { ClaudeMark } from "../../src/store/changes.js";
import { fromFiles } from "../../src/store/format.js";
import { boardHistory } from "../../src/store/history.js";
import type { BoardState } from "../../src/store/live.js";
import type { RawBoard } from "../../src/store/merge.js";
import { openRepo } from "./git.js";
import { boardFile, openBoardDir, RefsError, rootDir } from "./refs.js";
import fs from "node:fs/promises";
import { basename } from "node:path";

// Threads: what Claude reads of them and the two things it may do, start one and answer.
// Editing, resolving and deleting are the user's, so nothing here can.

type On = { id: string; type: string; words: string };
export type Thread = { id: string; on?: On; x: number; y: number; resolved: boolean; messages: { author: string; text: string; at?: string }[] };

const typeOf = (n: BoardNode) => (n.type === "media" ? "card" : n.type === "memo" ? (n.data.look ?? "note") : n.type === "ink" ? "drawing" : (n.type as string));
const wordsOf = (n: BoardNode) => (n.type === "media" ? n.data.file : n.type === "frame" ? n.data.title : n.type === "page" ? n.data.page : n.type === "memo" || n.type === "comment" ? n.data.text : "");
/** A comment the user has placed and is still writing: the app saves it without words. */
const unposted = (d: CommentData) => d.text.trim() === "" && !d.replies?.length;
const round = (v: number) => Math.round(v * 10) / 10;

export async function getComments(board: string, open?: boolean): Promise<Thread[]> {
  const raw: RawBoard = await boardFile(await openBoardDir(board));
  const { nodes } = fromFiles({ board: raw, md: new Map(), files: new Set(), fileUrl: () => "" });
  return nodes.flatMap((n): Thread[] => {
    if (n.type !== "comment" || unposted(n.data) || (open !== undefined && open === (n.data.resolved === true))) return [];
    const host = nodes.find((h) => h.id === n.parentId);
    const { x, y } = nodeRect(nodes, n.id);
    return [{ id: n.id, ...(host ? { on: { id: host.id, type: typeOf(host), words: wordsOf(host) } } : {}), x: round(x), y: round(y), resolved: n.data.resolved === true, messages: messagesOf(n.data).map(({ id: _id, ...m }) => m) }];
  });
}

const words = (text: string) => {
  if (text.trim() === "") throw new RefsError("text is empty");
  return text.trim();
};

/** A new thread of Claude's on an item (beside it, as the app does) or on a spot. */
export function startThread(s: BoardState, where: { on?: string; at?: { x: number; y: number } }, text: string, mark: ClaudeMark): { state: BoardState; id: string } {
  if ((where.on === undefined) === (where.at === undefined)) throw new RefsError("give either `on` or `at`");
  const host = where.on === undefined ? null : s.nodes.find((n) => n.id === where.on);
  if (host === undefined) throw new RefsError(s.edges.some((e) => e.id === where.on) ? "a comment cannot sit on an arrow; use `at`" : `"${where.on}" is not on this board`);
  if (host?.type === "comment") throw new RefsError(`"${host.id}" is a comment; answer it with reply_comment`);
  const r = host && nodeRect(s.nodes, host.id);
  // In the item's top right corner, below Claude's badge when it has one; just inside a frame, which holds its own things.
  const at = r ? (host.type === "frame" ? { x: r.x + 12, y: r.y + 12 } : { x: r.x + r.w - 36, y: r.y + (host.data.claude ? 24 : 8) }) : where.at!;
  const made = makeComment(at, s.nodes, host?.id ?? null, CLAUDE);
  const temp = made.find((n) => !s.nodes.some((o) => o.id === n.id))!.id;
  let id = "";
  do id = `comment-c${randomBytes(4).toString("hex")}`;
  while (s.nodes.some((n) => n.id === id));
  const nodes = made.map((n): BoardNode => {
    if (n.id !== temp || n.type !== "comment") return n;
    const { selected: _s, ...rest } = n;
    return { ...rest, id, data: { author: CLAUDE, text: words(text), at: mark.at, claude: mark } };
  });
  // On the bare canvas inside a frame it joins the frame, like the user's.
  return { state: { nodes: host ? nodes : reparent(nodes, id), edges: s.edges }, id };
}

export function answerThread(s: BoardState, comment: string, text: string, mark: ClaudeMark): { state: BoardState; reply: string } {
  const n = s.nodes.find((x) => x.id === comment);
  if (!n) throw new RefsError(`"${comment}" is not on this board; the user may have deleted it`);
  if (n.type !== "comment") throw new RefsError(`"${comment}" is not a comment`);
  if (unposted(n.data)) throw new RefsError(`"${comment}" is still being written by the user`);
  const data = addReply(n.data, CLAUDE, words(text), new Date(mark.at));
  const own = n.data.claude?.made ? { made: true as const } : {};
  const next = { ...n, data: { ...data, claude: { ...own, change: mark.change, at: mark.at } } };
  return { state: { nodes: s.nodes.map((x) => (x.id === comment ? next : x)), edges: s.edges }, reply: data.replies![data.replies!.length - 1].id };
}

const MOST = 100;

/** The board's versions, newest first. Reading only: nothing here can bring one back. */
export async function getHistory(board: string): Promise<{ history: "off" } | { versions: { at: string; who: string; text: string }[]; more?: true }> {
  const dir = await openBoardDir(board);
  const repo = await openRepo(await fs.realpath(rootDir()));
  if (!repo) return { history: "off" };
  const all = await boardHistory(repo, basename(dir));
  return { versions: all.slice(0, MOST).map(({ at, who, text }) => ({ at, who, text })), ...(all.length > MOST ? { more: true as const } : {}) };
}
