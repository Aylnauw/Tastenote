import type { Edge } from "@xyflow/react";
import { frameBounds, thumbSize } from "./geometry";
import { frameZ } from "./model/frames";
import type { BoardNode, MediaData } from "./types";

// Seed files: video and PSD cards use their preview image as the original (M4 plan); kind stays.
// Positions are canvas px at zoom 1 (design/surface.html window.V.pos).
const FRAME_PAD = 22;
const hvid: MediaData = {
  kind: "Video", name: "Opus 5.5 Reel.mp4", file: "Opus 5.5 Reel.jpg", src: "/demo/vid-horizontal.jpg", tw: 280, ar: 9 / 16,
  frame: "F 0060 / 0450", verdict: null,
  pins: [{ id: "p-demo0001", kind: "steal", text: "Two tones in the headline: white first, then red.", x: 0.5, y: 0.55 }],
};
const vid: MediaData = {
  kind: "Video", name: "what-if-gravity-reversed.mp4", file: "what-if-gravity-reversed.jpg", src: "/demo/vid-vertical.jpg", tw: 148, ar: 16 / 9,
  frame: "F 0270 / 0810", playing: true, verdict: null,
  pins: [
    { id: "p-demo0002", kind: "steal", text: "The gag reads in one second." },
    { id: "p-demo0003", kind: "steal", text: "HUD numbers on the left give the fall a sense of scale.", x: 0.2, y: 0.75 },
  ],
};
const img: MediaData = {
  kind: "Image", name: "APC_0057.jpg", file: "APC_0057.jpg", src: "/demo/image.jpg", tw: 132, ar: 5 / 4,
  verdict: null,
  pins: [{ id: "p-demo0004", kind: "skip", text: "The grain at the bottom is too rough.", x: 0.5, y: 0.9 }],
};
const psd: MediaData = {
  kind: "PSD", name: "Liquid.psd", file: "Liquid.png", src: "/demo/psd.png", tw: 104, ar: 16 / 9,
  verdict: null,
};
const link: MediaData = {
  kind: "Link", name: "Golden Hour, post 1", file: "Golden Hour, post 1.md", thumb: "Golden Hour, post 1.jpg", src: "/demo/link.jpg", tw: 260, ar: 0.5,
  verdict: null,
};

const abs = {
  hvid: { x: 88, y: 160 },
  vid: { x: 404, y: 160 },
  img: { x: 88, y: 362 },
};
const fb = frameBounds(
  [
    { ...abs.vid, ...thumbSize(vid) },
    { ...abs.hvid, ...thumbSize(hvid) },
    { ...abs.img, ...thumbSize(img) },
  ],
  FRAME_PAD,
);
const rel = (p: { x: number; y: number }) => ({ x: p.x - fb.x, y: p.y - fb.y });

const baseNodes: BoardNode[] = [
  { id: "frame", type: "frame", position: { x: fb.x, y: fb.y }, width: fb.w, height: fb.h, data: { title: "Opener ideas" } },
  { id: "hvid", type: "media", parentId: "frame", position: rel(abs.hvid), data: hvid },
  { id: "vid", type: "media", parentId: "frame", position: rel(abs.vid), selected: true, data: vid },
  { id: "img", type: "media", parentId: "frame", position: rel(abs.img), data: img },
  { id: "memo", type: "memo", position: { x: 650, y: 326 }, width: 184, height: 184,
    data: { text: "Title lands in 0.3 s. Steal the overshoot on the type, skip the camera shake.", author: "Aylyn" } },
  { id: "psd", type: "media", position: { x: 690, y: 560 }, data: psd },
  { id: "link", type: "media", position: { x: 300, y: 590 }, data: link },
  { id: "comment", type: "comment", position: { x: 64, y: 600 },
    data: { author: "Aylyn", text: "Cut two frames earlier?" } },
];

export const demoNodes: BoardNode[] = baseNodes.map((n) => (n.type === "frame" ? { ...n, zIndex: frameZ(baseNodes, n.id) } : n));

export const demoEdges: Edge[] = [{ id: "vid-memo", source: "vid", target: "memo", sourceHandle: "r", targetHandle: "l", type: "elbow" }];
