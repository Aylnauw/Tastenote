import { coverRect } from "../model/pins";
import type { BoardNode } from "../types";
import type { Playback } from "../../video/PlaybackContext";
import type { PinSpot } from "./usePins";

/** Where a press with the pin tool lands on a card: the spot of its picture, or {} (the whole card) when it has none; null when it takes no pin there. */
export function spotAt(e: React.MouseEvent, node: BoardNode, playback: Playback): PinSpot | null {
  if (node.type !== "media" || node.data.kind === "Audio" || node.data.copying) return null;
  const thumb = (e.target as Element).closest(".react-flow__node")?.querySelector(".thumb");
  if (!thumb) return {};
  const r = thumb.getBoundingClientRect();
  // A flipped card shows its picture mirrored: the spot pressed is the other side of the file's picture.
  const seen = e.clientX - r.left;
  const [x, y] = [node.data.flip ? r.width - seen : seen, e.clientY - r.top];
  if (x < 0 || x > r.width || y < 0 || y > r.height) return null;
  // The picture may be cut by its box: the spot is a share of the whole picture.
  const video = thumb.querySelector("video");
  const img = thumb.querySelector("img");
  const pic = video?.videoWidth ? { w: video.videoWidth, h: video.videoHeight } : img ? { w: img.naturalWidth, h: img.naturalHeight } : null;
  const c = coverRect({ w: r.width, h: r.height }, pic);
  const spot = { x: (x - c.x) / c.w, y: (y - c.y) / c.h };
  if (!node.data.play || node.data.missing) return spot;
  // A video still on its poster takes no pin: what is pinned must be the frame that is seen.
  if (!playback.frameReady(node.id)) return null;
  const t = playback.frameTime(node.id);
  return t === null ? spot : { ...spot, t };
}
