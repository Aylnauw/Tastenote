import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { previewJpeg } from "./image.js";
import { RefsError, getBoard, getReference, getTaste, listBoards, previewSource, search } from "./refs.js";
import { TOOLS } from "./tools.js";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const text = (value: unknown): Content => ({ type: "text", text: JSON.stringify(value) });
const fail = (e: unknown) => ({
  isError: true as const,
  content: [{ type: "text" as const, text: e instanceof RefsError ? e.message : `읽기 실패: ${e instanceof Error ? e.message : String(e)}` }],
});
async function reply(f: () => Promise<Content[]>) {
  try {
    return { content: await f() };
  } catch (e) {
    return fail(e);
  }
}
const describe = (name: string) => TOOLS.find((t) => t.name === name)!.description;

const server = new McpServer({ name: "tastenote", version: "1.0.1" });
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

server.registerTool("list_boards", { description: describe("list_boards"), annotations: readOnly }, () => reply(async () => [text(await listBoards())]));

server.registerTool(
  "get_board",
  { description: describe("get_board"), inputSchema: { board: z.string().describe("Board folder name") }, annotations: readOnly },
  ({ board }) => reply(async () => [text(await getBoard(board))]),
);

server.registerTool(
  "get_reference",
  {
    description: describe("get_reference"),
    inputSchema: {
      board: z.string().describe("Board folder name"),
      file: z.string().describe("Card file name as returned by get_board"),
      image: z.boolean().optional().describe("Also return a preview image (JPEG, long side at most 768px)"),
    },
    annotations: readOnly,
  },
  ({ board, file, image }) =>
    reply(async () => {
      const ref = await getReference(board, file);
      const out: Content[] = [text(ref)];
      if (image) {
        const src = await previewSource(board, file);
        const jpeg = src === null ? null : await previewJpeg(src);
        if (jpeg) out.push({ type: "image", data: jpeg.toString("base64"), mimeType: "image/jpeg" });
        else out.push({ type: "text", text: "no preview" });
      }
      return out;
    }),
);

server.registerTool(
  "get_taste",
  { description: describe("get_taste"), inputSchema: { board: z.string().optional().describe("Board folder name; omit for all boards") }, annotations: readOnly },
  ({ board }) => reply(async () => [text(await getTaste(board))]),
);

server.registerTool(
  "search_references",
  {
    description: describe("search_references"),
    inputSchema: {
      query: z.string().describe("Text to look for, case-insensitive"),
      verdict: z.enum(["like", "dislike"]).optional().describe("Only cards with this verdict"),
    },
    annotations: readOnly,
  },
  ({ query, verdict }) => reply(async () => [text(await search(query, verdict))]),
);

await server.connect(new StdioServerTransport());
