import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pinPictures } from "./picture.js";

const marks = fileURLToPath(new URL("../../tests/fixtures/video/marks.mp4", import.meta.url));
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(join(tmpdir(), "tastenote-pic-test-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
/** Temp folders of pinPictures in this test's own temp root: other test files make theirs elsewhere. */
const leftovers = () => fs.readdirSync(dir).filter((n) => n.startsWith("tastenote-mcp-pin-")).length;

type Rgb = [number, number, number];
/** A dark grey picture with a red square centred on (mx, my), 0..1, written through sips as `name`. */
function marked(name: string, w: number, h: number, mx: number, my: number, noise = false): string {
  const row = Math.ceil((w * 3) / 4) * 4;
  const header = Buffer.alloc(54);
  header.write("BM");
  header.writeUInt32LE(54 + row * h, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(w, 18);
  header.writeInt32LE(-h, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  const pix = Buffer.alloc(row * h, 40);
  let seed = 123456789;
  if (noise) for (let i = 0; i < pix.length; i++) pix[i] = (seed = (seed * 1664525 + 1013904223) >>> 0) >>> 24;
  const half = Math.round(Math.min(w, h) * 0.04);
  for (let y = Math.round(my * h) - half; y < my * h + half; y++)
    for (let x = Math.round(mx * w) - half; x < mx * w + half; x++) if (x >= 0 && x < w && y >= 0 && y < h) pix.set([0, 0, 255], y * row + x * 3);
  const bmp = join(dir, "src.bmp");
  fs.writeFileSync(bmp, Buffer.concat([header, pix]));
  const out = join(dir, name);
  execFileSync("sips", ["-s", "format", name.endsWith(".png") ? "png" : "jpeg", bmp, "--out", out], { stdio: "ignore" });
  return out;
}

/** The pixels of a JPEG: size and the colour at a share of it. */
function look(jpeg: Buffer): { w: number; h: number; at: (x: number, y: number) => Rgb } {
  const src = join(dir, "look.jpg");
  const out = join(dir, "look.bmp");
  fs.writeFileSync(src, jpeg);
  execFileSync("sips", ["-s", "format", "bmp", src, "--out", out], { stdio: "ignore" });
  const b = fs.readFileSync(out);
  const off = b.readUInt32LE(10);
  const w = b.readInt32LE(18);
  const signed = b.readInt32LE(22);
  const h = Math.abs(signed);
  const bytes = b.readUInt16LE(28) / 8;
  const row = Math.ceil((w * bytes) / 4) * 4;
  return {
    w,
    h,
    at: (x, y) => {
      const px = Math.min(w - 1, Math.floor(x * w));
      const py = Math.min(h - 1, Math.floor(y * h));
      const i = off + (signed < 0 ? py : h - 1 - py) * row + px * bytes;
      return [b[i + 2], b[i + 1], b[i]];
    },
  };
}
const isRed = ([r, g, b]: Rgb) => r > 180 && g < 90 && b < 90;

/** The same JPEG with an EXIF orientation tag put in front of its data. */
function turned(jpeg: string, orientation: number): string {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  const src = fs.readFileSync(jpeg);
  const out = join(dir, "turned.jpg");
  fs.writeFileSync(out, Buffer.concat([src.subarray(0, 2), head, body, src.subarray(2)]));
  return out;
}

const pin = (p: object) => ({ id: "p", kind: "steal" as const, text: "x", ...p });

describe.skipIf(process.platform !== "darwin")("the picture of a pin", () => {
  it("crops around the spot, also at an edge, and says where the spot is in the crop", async () => {
    const src = marked("a.png", 2000, 1000, 0.8, 0.2);
    const [crop, ...rest] = await pinPictures(src, pin({ x: 0.8, y: 0.2 }));
    expect(rest).toEqual([]);
    expect(crop.what).toBe("crop");
    expect(crop.spot!.x).toBeCloseTo(0.5, 2);
    expect(crop.spot!.y).toBeCloseTo(0.3, 2);
    const p = look(crop.jpeg);
    expect([p.w, p.h]).toEqual([667, 667]);
    expect(isRed(p.at(crop.spot!.x, crop.spot!.y))).toBe(true);
    expect(isRed(p.at(0.1, 0.9))).toBe(false);
  });

  it("finds the spot of a photo stored on its side", async () => {
    // Stored 1000x600 with the mark at (0.2, 0.2); shown turned a quarter, the mark is at (0.8, 0.2).
    const src = turned(marked("b.jpg", 1000, 600, 0.2, 0.2), 6);
    const [crop] = await pinPictures(src, pin({ x: 0.8, y: 0.2 }));
    expect(isRed(look(crop.jpeg).at(crop.spot!.x, crop.spot!.y))).toBe(true);
    const [whole] = await pinPictures(src, pin({}));
    expect(whole.what).toBe("picture");
    const p = look(whole.jpeg);
    expect([p.w, p.h]).toEqual([461, 768]);
    expect(isRed(p.at(0.8, 0.2))).toBe(true);
  });

  it("returns the pinned video frame and its crop, frame for frame", async () => {
    for (const n of [0, 1, 17, 29]) {
      const [frame, crop] = await pinPictures(marks, pin({ x: 0.8, y: 0.2, t: Number((n / 30).toFixed(6)) }));
      expect([frame.what, crop.what]).toEqual(["frame", "crop"]);
      const p = look(frame.jpeg);
      // The frame's number, in five black or white squares.
      const read = [0, 1, 2, 3, 4].reduce((v, k) => v + ((p.at((36 + 50 * k) / 320, 145 / 180)[0] > 128 ? 1 : 0) << k), 0);
      expect(read).toBe(n);
      expect(look(crop.jpeg).at(crop.spot!.x, crop.spot!.y)[0]).toBeGreaterThan(200);
    }
  });

  it("keeps to 768 px, 300 KB and a second, and leaves nothing behind", async () => {
    const src = marked("big.png", 4000, 3000, 0.5, 0.5, true);
    const system = process.env.TMPDIR;
    process.env.TMPDIR = dir;
    for (const p of [pin({ x: 0.5, y: 0.5 }), pin({})]) {
      const t = performance.now();
      const [one] = await pinPictures(src, p);
      const ms = performance.now() - t;
      const size = look(one.jpeg);
      console.log(`PERF pin picture ${one.what}: ${ms.toFixed(0)}ms, ${size.w}x${size.h}, ${(one.jpeg.length / 1024).toFixed(0)}KB`);
      expect(Math.max(size.w, size.h)).toBeLessThanOrEqual(768);
      expect(one.jpeg.length).toBeLessThanOrEqual(300 * 1024);
      expect(ms).toBeLessThanOrEqual(1000);
    }
    const t = performance.now();
    await pinPictures(marks, pin({ x: 0.5, y: 0.5, t: 0.5 }));
    console.log(`PERF pin picture video frame and crop: ${(performance.now() - t).toFixed(0)}ms`);
    expect(performance.now() - t).toBeLessThanOrEqual(1000);
    expect(leftovers()).toBe(0);
    if (system === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = system;
  });

  it("returns nothing for a file it cannot read", async () => {
    fs.writeFileSync(join(dir, "bad.png"), "not an image");
    expect(await pinPictures(join(dir, "bad.png"), pin({ x: 0.5, y: 0.5 }))).toEqual([]);
    expect(await pinPictures(join(dir, "bad.png"), pin({ t: 1 }))).toEqual([]);
  });
});
