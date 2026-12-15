import { expect, test } from "vitest";
import { isHttpUrl, kindOf, linkMdName, skippedText, today } from "./rules";

test("kindOf", () => {
  expect(kindOf("a.MOV")).toBe("Video"); expect(kindOf("a.heic")).toBe("Image");
  expect(kindOf("a.psd")).toBe("PSD"); expect(kindOf("logo.ai")).toBe("AI");
  expect(kindOf("a.zip")).toBeNull(); expect(kindOf("a.md")).toBeNull(); expect(kindOf("README")).toBeNull();
});
test("linkMdName", () => {
  const none = new Set<string>();
  expect(linkMdName("https://www.youtube.com/watch?v=dQw4w9WgXcQ", none)).toBe("youtube.com-watch-dQw4w9WgXcQ.md");
  expect(linkMdName("https://www.instagram.com/reel/C1a2b3/?igsh=xyz", none)).toBe("instagram.com-reel-C1a2b3.md");
  expect(linkMdName("https://example.com/", none)).toBe("example.com.md");
  expect(linkMdName("https://example.com/a b/한글", none)).toBe("example.com-a-b-한글.md");
  expect(linkMdName("https://example.com/", new Set(["example.com.md"]))).toBe("example.com-2.md");
  expect(linkMdName("https://x.com/" + "a".repeat(200), none).length).toBeLessThanOrEqual(80 + 3);
});
test("today is local", () => expect(today(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05"));
test("skippedText names the files", () => {
  const tail = ". Tastenote takes video, sound, images, PSD and AI.";
  expect(skippedText(["a.zip"])).toBe(`Skipped a.zip${tail}`);
  expect(skippedText(["a.zip", "b.txt"])).toBe(`Skipped a.zip and b.txt${tail}`);
  expect(skippedText(["a.zip", "b.txt", "c", "d"])).toBe(`Skipped a.zip, b.txt and 2 more${tail}`);
  expect(skippedText(["a.zip", "b.txt", "c"])).toBe(`Skipped a.zip, b.txt and 1 more${tail}`);
  expect(skippedText([""])).toBe(`Skipped 1 item${tail}`);
  expect(skippedText(["a.zip", ""])).toBe(`Skipped a.zip and 1 item${tail}`);
});
test("isHttpUrl", () => {
  expect(isHttpUrl("https://a.com/x")).toBe(true); expect(isHttpUrl("http://a.com")).toBe(true);
  expect(isHttpUrl("ftp://a.com")).toBe(false); expect(isHttpUrl("hello world")).toBe(false);
});
