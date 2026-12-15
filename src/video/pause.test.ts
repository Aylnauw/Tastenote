import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type Playback, shownTime, usePlayback } from "./PlaybackContext";

/** The hook as a card uses it, over a stand-in for the video element. */
function setup(over: Partial<Record<"currentTime" | "duration" | "ended" | "seeking", unknown>> = {}) {
  let p!: Playback;
  const Host = () => {
    p = usePlayback(() => ({ frames: 300, fps: 60, duration: 5, variable: false }));
    return null;
  };
  renderToString(createElement(Host));
  const seeks: number[] = [];
  let now = 0;
  const el = {
    duration: 5, ended: false, seeking: false, paused: true, error: null, readyState: 4,
    play: async () => {}, pause: () => {},
    get currentTime() { return now; },
    set currentTime(t: number) { seeks.push(t); now = t; },
  };
  const video = el as unknown as HTMLVideoElement;
  p.register("v", video);
  p.toggle("v");
  const { currentTime, ...rest } = over;
  Object.assign(el, rest);
  now = (currentTime as number | undefined) ?? 0;
  seeks.length = 0;
  return { p, video, seeks };
}

describe("pausing a video", () => {
  it("settles the picture on the frame its number names", () => {
    // The picture ran two frames on (31) before the frame callback said so (29).
    const { p, video, seeks } = setup({ currentTime: 31 / 60 });
    shownTime.set(video, 29 / 60);
    p.toggle("v");
    expect(seeks).toEqual([29 / 60 + 0.001]);
    expect(p.frameTime("v")).toBe(29 / 60);
  });
  it("does the same when another card or the canvas is selected", () => {
    const { p, video, seeks } = setup({ currentTime: 65 / 60 });
    shownTime.set(video, 64 / 60);
    p.stop();
    expect(seeks).toEqual([64 / 60 + 0.001]);
  });
  it("leaves a video that reached its end there, so Play starts it over", () => {
    const { video, seeks } = setup({ currentTime: 5, ended: true });
    shownTime.set(video, 299 / 60);
    video.onended!(new Event("ended"));
    expect(seeks).toEqual([]);
  });
  it("does not take back a jump that is still on its way", () => {
    const { p, video, seeks } = setup({ currentTime: 4, seeking: true });
    shownTime.set(video, 1);
    p.toggle("v");
    expect(seeks).toEqual([]);
  });
  it("does not go back to a frame far from where the video is", () => {
    const { p, video, seeks } = setup({ currentTime: 4 });
    shownTime.set(video, 1);
    p.toggle("v");
    expect(seeks).toEqual([]);
  });
  it("leaves sound, which has no frames, where it stopped", () => {
    const { p, seeks } = setup({ currentTime: 2 });
    p.toggle("v");
    expect(seeks).toEqual([]);
  });
});
