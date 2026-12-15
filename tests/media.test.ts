// Saving media: the line of downloads, the words the user reads, and the card that arrives.
import { describe, expect, it } from "vitest";
import type { BoardNode, MediaData } from "../src/board/types";
import type { Delivered, Item, MediaHost, Progress } from "../src/media/host";
import { createQueue, type Job, type NewJob } from "../src/media/queue";
import { addResult, addToClosedBoard, resultMd } from "../src/media/result";
import { bigWords, expectedBytes, missingTools, problemLine, problemWords, progressWords, qualityLabel, sizeLine } from "../src/media/words";
import { fromFiles } from "../src/store/format";
import { memoryFs } from "../src/store/memoryFs";
import { loadBoard } from "../src/store/boards";

const request = { url: "https://a.example/p", index: null, format: "mp4" as const, res: null, expect: null, bigOk: false };
const job = (more: Partial<NewJob> = {}): NewJob => ({ board: "B", origin: "page", source: "https://a.example/p", title: "Film", request, ...more });

/** A host whose downloads finish when the test says so. */
function fakeHost() {
  const log: string[] = [];
  const waiting = new Map<string, { resolve(): void; reject(e: unknown): void }>();
  let tell: (p: Progress) => void = () => {};
  const host: MediaHost = {
    tools: async () => ({ ytdlp: true, ffmpeg: true, free: null }),
    info: async () => [],
    fetch: (key, req) => {
      log.push(`fetch ${req.url}${req.bigOk ? " big" : ""}`);
      return new Promise((resolve, reject) => waiting.set(key, { resolve: () => resolve({ ext: "mp4", bytes: 5 }), reject }));
    },
    deliver: async (_key, board, title) => {
      log.push(`deliver ${board}/${title}`);
      return { to: "board", file: `${title}.mp4`, bytes: 5 };
    },
    cancel: async (key) => {
      log.push("cancel");
      waiting.get(key)?.reject({ code: "cancelled" });
    },
    progress: (f) => {
      tell = f;
      return () => {};
    },
  };
  return { host, log, waiting, tell: (p: Progress) => tell(p) };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the line of downloads", () => {
  const start = () => {
    const h = fakeHost();
    const got: Delivered[] = [];
    const q = createQueue(h.host, () => "md", async (_j, d) => void got.push(d));
    const finish = async (i = 0) => {
      h.waiting.get(q.jobs()[i].key)!.resolve();
      await settle();
    };
    return { ...h, q, got, finish };
  };

  it("runs one at a time, in order", async () => {
    const t = start();
    t.q.add(job());
    t.q.add(job({ title: "Second", request: { ...request, url: "https://a.example/2" } }));
    expect(t.q.jobs().map((j) => j.state)).toEqual(["downloading", "waiting"]);
    expect(t.log).toEqual(["fetch https://a.example/p"]);
    await t.finish();
    expect(t.log).toEqual(["fetch https://a.example/p", "deliver B/Film", "fetch https://a.example/2"]);
    expect(t.got).toHaveLength(1);
    expect(t.q.jobs()).toHaveLength(1);
  });

  it("says how far the running one is", async () => {
    const t = start();
    t.q.add(job());
    const key = t.q.jobs()[0].key;
    t.tell({ job: key, phase: "downloading", done: 16, total: 48 });
    expect(t.q.jobs()[0]).toMatchObject({ state: "downloading", done: 16, total: 48 });
    t.tell({ job: key, phase: "converting", part: 0.62 });
    expect(t.q.jobs()[0]).toMatchObject({ state: "converting", done: 16, part: 0.62 });
    t.tell({ job: "another", phase: "saving" });
    expect(t.q.jobs()[0].state).toBe("converting");
  });

  it("cancels a waiting one without a word to the running one, and the running one for the next", async () => {
    const t = start();
    t.q.add(job());
    t.q.add(job({ title: "Second" }));
    t.q.add(job({ title: "Third" }));
    t.q.cancel(t.q.jobs()[1].key);
    expect(t.q.jobs().map((j) => j.title)).toEqual(["Film", "Third"]);
    t.q.cancel(t.q.jobs()[0].key);
    await settle();
    expect(t.q.jobs().map((j) => [j.title, j.state])).toEqual([["Third", "downloading"]]);
    expect(t.log.filter((l) => l.startsWith("deliver"))).toEqual([]);
  });

  it("keeps a failed one, lets the next run, and tries again when asked", async () => {
    const t = start();
    t.q.add(job());
    t.q.add(job({ title: "Second" }));
    t.waiting.get(t.q.jobs()[0].key)!.reject({ code: "nothing" });
    await settle();
    expect(t.q.jobs().map((j) => [j.title, j.state])).toEqual([["Film", "failed"], ["Second", "downloading"]]);
    expect(t.q.busy()).toBe(true);
    await t.finish(1);
    expect(t.q.busy()).toBe(false);
    t.q.retry(t.q.jobs()[0].key);
    expect(t.q.jobs()[0].state).toBe("downloading");
  });

  it("asks about a size, and goes on when told to", async () => {
    const t = start();
    t.q.add(job());
    t.waiting.get(t.q.jobs()[0].key)!.reject({ code: "big", bytes: null, disk: false });
    await settle();
    expect(t.q.jobs()[0]).toMatchObject({ state: "ask" });
    t.q.retry(t.q.jobs()[0].key, true);
    expect(t.log.at(-1)).toBe("fetch https://a.example/p big");
  });

  it("delivers to the board's name at the end of the download", async () => {
    const t = start();
    t.q.add(job());
    t.q.renamed("B", "Better name");
    await t.finish();
    expect(t.log).toContain("deliver Better name/Film");
  });
});

describe("what is read about it", () => {
  const item: Item = { index: null, title: "f", duration: 9, drm: false, live: false, ext: "mp4", bytes: 70, audioBytes: 4, hasVideo: true, qualities: [{ res: 2160, bytes: 900, h264: false }, { res: 1080, bytes: 48, h264: true }, { res: 720, bytes: 20, h264: true }] };

  it("counts the size of what would be fetched", () => {
    expect(expectedBytes(item, "mp4", null)).toBe(48);
    expect(expectedBytes(item, "mov", 2160)).toBe(900);
    expect(expectedBytes(item, "mp4", 480)).toBe(20);
    expect(expectedBytes(item, "mp3", null)).toBe(4);
    expect(expectedBytes({ ...item, qualities: [], bytes: null }, "mp4", null)).toBeNull();
    expect(expectedBytes({ ...item, hasVideo: false, audioBytes: null, qualities: [] }, "audio", null)).toBe(70);
    expect(sizeLine([item], null)).toBe("Size unknown. Asks at 2 GB.");
    expect(sizeLine([item], 48_000_000)).toBe("About 48 MB");
    expect(sizeLine([item, item], null)).toBe("2 on this page. Size unknown");
  });

  it("promises H.264 only where it comes out so", () => {
    const vp9 = [{ res: 1080, bytes: null, h264: false }];
    expect(qualityLabel(null, "mp4", vp9)).toBe("Up to 1080p, H.264");
    expect(qualityLabel(null, "video", vp9)).toBe("Up to 1080p");
    expect(qualityLabel(720, "video", item.qualities)).toBe("Up to 720p, H.264");
    expect(qualityLabel(null, "video", [])).toBe("Up to 1080p");
  });

  it("names what is missing, with the command", () => {
    expect(missingTools({ ytdlp: true, ffmpeg: true })).toBeNull();
    expect(missingTools({ ytdlp: false, ffmpeg: true })).toMatchObject({ title: "yt-dlp is not installed", command: "brew install yt-dlp" });
    expect(missingTools({ ytdlp: true, ffmpeg: false })).toMatchObject({ title: "ffmpeg is not installed", command: "brew install ffmpeg" });
    expect(missingTools({ ytdlp: false, ffmpeg: false })).toMatchObject({ title: "yt-dlp and ffmpeg are not installed", command: "brew install yt-dlp ffmpeg" });
  });

  it("has words for every reason", () => {
    for (const code of ["address", "tools", "drm", "live", "playlist", "nothing", "offline", "timeout", "unreadable", "no-sound", "no-picture", "big", "failed"]) {
      const said = problemWords({ code });
      expect(said.title.length, code).toBeGreaterThan(5);
      expect(said.body.length, code).toBeGreaterThan(5);
    }
    expect(problemWords({ code: "nothing" })).toMatchObject({ command: "brew upgrade yt-dlp" });
    expect(problemWords({ code: "nothing" }).body).toContain("sign-in");
    expect(problemLine({ code: "nothing" })).toBe("Couldn't save. yt-dlp may be out of date.");
    expect(bigWords({ bytes: 3_400_000_000 }, 61_000_000_000).body).toBe("About 3.4 GB will be downloaded. 61 GB is free on this disk.");
  });

  it("says how far a download is", () => {
    expect(progressWords("downloading", 16_000_000, 48_000_000, null, "mp4")).toMatchObject({ line: "Downloading, 16 MB of 48 MB" });
    expect(progressWords("downloading", 16_000_000, null, null, "mp4")).toEqual({ line: "Downloading, 16 MB", filled: null });
    expect(progressWords("converting", 0, null, 0.62, "mp4")).toEqual({ line: "Converting to MP4, 62%", filled: 0.62 });
    expect(progressWords("waiting", 0, null, null, "mp4").line).toBe("Waiting");
  });
});

describe("the card that arrives", () => {
  const url = (f: string) => `file://${f}`;
  const page: BoardNode = { id: "page", type: "media", position: { x: 0, y: 0 }, selected: true, data: { kind: "Link", name: "p", file: "p.md", src: "", tw: 280, ar: 0.6, verdict: null, source: "https://a.example/p" } };
  const full: Job = { ...job(), key: "k", state: "saving", done: 0, total: null, part: null, problem: null };
  const now = new Date(2026, 11, 14);

  it("is one card to the right with one arrow and the page's address, selection untouched", () => {
    const r = addResult([page], [], full, { to: "board", file: "Film.mp4", bytes: 5 }, url, now);
    expect(r.nodes).toHaveLength(2);
    expect(r.edges).toMatchObject([{ source: "page", target: r.id, sourceHandle: "r", targetHandle: "l" }]);
    const made = r.nodes[1];
    expect(made.data).toMatchObject({ kind: "Video", file: "Film.mp4", source: "https://a.example/p", added: "2026-12-14", bytes: 5, play: "file://Film.mp4" });
    expect(made.position.x).toBeGreaterThan(280);
    expect(r.nodes.map((n) => !!n.selected)).toEqual([true, false]);
    const sound = addResult(r.nodes, r.edges, { ...full, request: { ...request, format: "m4a" } }, { to: "board", file: "Film.m4a", bytes: 5 }, url, now);
    expect(sound.nodes[2].data).toMatchObject({ kind: "Audio", tw: 280 });
    expect(sound.edges).toHaveLength(2);
    expect(sound.nodes[2].position).not.toEqual(made.position);
  });

  it("goes below the page card when the web panel is open", () => {
    const r = addResult([page], [], full, { to: "board", file: "Film.mp4", bytes: 5 }, url, now, true);
    expect(r.nodes[1].position.y).toBeGreaterThan(280 * 0.6);
    expect(r.nodes[1].position.x).toBeLessThan(280);
    expect(r.edges).toMatchObject([{ sourceHandle: "b", targetHandle: "t" }]);
  });

  it("stays in the page card's column beside the panel, under what is already there", () => {
    const other: BoardNode = { id: "o", type: "memo", position: { x: 0, y: 260 }, width: 200, height: 200, data: { text: "t", author: "a" } };
    const r = addResult([page, other], [], full, { to: "board", file: "Film.mp4", bytes: 5 }, url, now, true);
    const made = r.nodes[2];
    expect(made.position.x + 140).toBe(140);
    expect(made.position.y).toBeGreaterThanOrEqual(460);
  });

  it("is still added when the page card is gone, without an arrow", () => {
    const r = addResult([], [], full, { to: "board", file: "Film.mp4", bytes: 5 }, url, now);
    expect([r.nodes.length, r.edges.length]).toEqual([1, 0]);
  });

  it("keeps its source in the note that goes beside it outside a board", () => {
    expect(resultMd(full, now)).toBe('---\nkind: "Video"\nsource: "https://a.example/p"\nadded: "2026-12-14"\n---\n');
  });

  it("goes onto a board that is not open, keeping what is there", async () => {
    const fs = memoryFs();
    await fs.writeText("B/board.json", JSON.stringify({ version: 1, nodes: [{ id: "page", type: "media", file: "p.md", position: { x: 0, y: 0 }, tw: 280, ar: 0.6 }, { id: "m", type: "memo", position: { x: 900, y: 0 }, data: { text: "mine", author: "a" } }], edges: [] }));
    await fs.writeText("B/p.md", '---\nsource: "https://a.example/p"\n---\nmy note\n');
    await fs.writeText("B/Film.mp4", "x");
    await addToClosedBoard(fs, full, { to: "board", file: "Film.mp4", bytes: 1 });
    const after = await loadBoard(fs, "B");
    expect(after.nodes.map((n) => n.type)).toEqual(["media", "memo", "media"]);
    expect(after.edges).toHaveLength(1);
    expect((after.nodes[2].data as MediaData).source).toBe("https://a.example/p");
    expect(await fs.readText("B/p.md")).toContain("my note");
    expect(await fs.readText("B/Film.mp4.md")).toContain('source: "https://a.example/p"');
  });

  it("is loaded back from the board's own files", () => {
    const loaded = fromFiles({ board: "x", md: new Map([["Film.mp4.md", resultMd(full, now)]]), files: new Set(["Film.mp4", "Film.mp4.md"]), fileUrl: url });
    expect((loaded.nodes[0].data as MediaData).source).toBe("https://a.example/p");
  });
});
