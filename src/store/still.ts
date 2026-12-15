// A still of a video: "<video> at 0m13.40s.png", a picture card of its own whose md says which video
// and at what time. Imports only types, so the MCP server loads it too.

/** A file name holds 255 bytes; the rest of the name, and a number, need some of them. */
const MOST_STEM = 180;

export function stillName(video: string, t: number): string {
  let stem = video.replace(/\.[^.]+$/, "");
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  while (bytes(stem) > MOST_STEM) stem = [...stem].slice(0, -1).join("");
  const all = Math.max(0, Math.round(t * 100));
  const h = Math.floor(all / 360_000);
  const m = Math.floor((all % 360_000) / 6000);
  const s = ((all % 6000) / 100).toFixed(2).padStart(5, "0");
  return `${stem.trim()} at ${h ? `${h}h${String(m).padStart(2, "0")}` : m}m${s}s.png`;
}

/** The md lines of its own a still carries. */
export const stillExtra = (video: string, t: number): string[] => [`frame_of: ${JSON.stringify(video)}`, `frame_time: ${Math.round(t * 1000) / 1000}`];
