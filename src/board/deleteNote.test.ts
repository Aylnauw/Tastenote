import { expect, test } from "vitest";
import { deletedText, filesLeft } from "./deleteNote";
import type { BoardNode } from "./types";

const media = (id: string) => ({ id, type: "media", position: { x: 0, y: 0 }, data: {} }) as unknown as BoardNode;
const memo = (id: string) => ({ id, type: "memo", position: { x: 0, y: 0 }, data: {} }) as unknown as BoardNode;

test("only cards with a file count: a memo or frame leaves nothing in the Inbox", () => {
  const all = [media("a"), media("b"), memo("m")];
  expect(filesLeft(all, [media("b")])).toBe(1);
  expect(filesLeft(all, [])).toBe(2);
  expect(filesLeft(all, [media("a"), media("b")])).toBe(0);
});

test("the message says the card is deleted and where the file is", () => {
  expect(deletedText(1, 1)).toBe("Deleted 1 item · its file is in the Inbox");
  expect(deletedText(3, 2)).toBe("Deleted 3 items · their files are in the Inbox");
  expect(deletedText(1, 0)).toBe("Deleted 1 item");
});
