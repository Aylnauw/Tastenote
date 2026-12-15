import { ElbowEdge } from "./edges/ElbowEdge";
import { CommentNode } from "./nodes/CommentNode";
import { FrameNode } from "./nodes/FrameNode";
import { MediaNode } from "./nodes/MediaNode";
import { MemoNode } from "./nodes/MemoNode";
import { InkNode } from "./nodes/InkNode";
import { PageNode } from "../wiki/PageNode";

export const nodeTypes = { media: MediaNode, memo: MemoNode, frame: FrameNode, comment: CommentNode, ink: InkNode, page: PageNode };
export const edgeTypes = { elbow: ElbowEdge };
