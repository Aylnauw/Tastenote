import { describe, expect, it } from "vitest";
import { playerOf, shotOf, videoOf, worthKeeping, youtubeOf } from "./sites";

describe("clean previews", () => {
  it("knows a YouTube video by every address it has", () => {
    for (const a of ["https://www.youtube.com/watch?v=aqz-KE-bpKQ&list=x", "https://youtu.be/aqz-KE-bpKQ?si=1", "https://m.youtube.com/watch?v=aqz-KE-bpKQ", "https://www.youtube.com/live/aqz-KE-bpKQ"]) expect(youtubeOf(a)).toMatchObject({ id: "aqz-KE-bpKQ", short: false });
    expect(youtubeOf("https://youtube.com/shorts/aqz-KE-bpKQ")?.short).toBe(true);
    for (const a of ["https://www.youtube.com/@blender", "https://www.youtube.com/watch", "https://notyoutube.com/watch?v=aqz-KE-bpKQ", "nonsense", 'https://youtu.be/a"b']) expect(youtubeOf(a)).toBeNull();
  });
  it("plays from the time in the address", () => {
    expect(playerOf("https://youtu.be/aqz-KE-bpKQ?t=1m5s")).toContain("&start=65");
    expect(playerOf("https://youtu.be/aqz-KE-bpKQ?t=90")).toContain("&start=90");
    expect(playerOf("https://youtu.be/aqz-KE-bpKQ")).not.toContain("start");
    expect(playerOf("https://example.com/")).toBeNull();
  });
  it("takes posts from where each site shows them cleanest, and other pages as they are", () => {
    expect(shotOf("https://x.com/jack/status/20?s=20")?.url).toBe("https://platform.twitter.com/embed/Tweet.html?id=20&theme=dark&dnt=true");
    expect(shotOf("https://twitter.com/jack/status/20")?.url).toContain("id=20");
    expect(shotOf("https://old.reddit.com/r/macapps/comments/abc/title/")?.url).toBe("https://www.reddit.com/r/macapps/comments/abc/title/");
    expect(shotOf("https://www.instagram.com/reel/Cabc_1/")?.url).toBe("https://www.instagram.com/reel/Cabc_1/embed/");
    for (const a of ["https://x.com/jack", "https://www.reddit.com/r/macapps/", "https://en.wikipedia.org/wiki/Reddit", "file:///etc/passwd"]) expect(shotOf(a)).toBeNull();
  });
  it("writes scripts that can run", () => {
    const body = Object.getPrototypeOf(async () => {}).constructor as FunctionConstructor;
    for (const a of ["https://youtu.be/aqz-KE-bpKQ", "https://x.com/jack/status/20", "https://www.reddit.com/r/a/comments/b/c/", "https://www.instagram.com/p/C1/", "https://vimeo.com/76979871"]) expect(() => new body(shotOf(a)!.script)).not.toThrow();
  });
  it("does not keep the pages of signing in or paying", () => {
    for (const a of ["https://accounts.google.com/v3/x", "https://a.example/login?next=/", "https://a.example/users/sign_in".replace("sign_in", "sign-in"), "https://x.com/i/flow/signup", "https://shop.example/cart", "about:blank"]) expect(worthKeeping(a)).toBe(false);
    for (const a of ["https://en.wikipedia.org/wiki/File:Reddit_logo_2023.svg", "https://a.example/blog/login-screens-we-love", "https://a.example/"]) expect(worthKeeping(a)).toBe(true);
  });
});

describe("videoOf", () => {
  it("knows a video's player on each site", () => {
    expect(videoOf("https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=90")).toEqual({ url: "https://www.youtube.com/embed/aqz-KE-bpKQ?playsinline=1&rel=0&start=90", w: 800, h: 450 });
    expect(videoOf("https://www.youtube.com/shorts/aqz-KE-bpKQ")).toMatchObject({ w: 360, h: 640 });
    expect(videoOf("https://vimeo.com/76979871")?.url).toBe("https://player.vimeo.com/video/76979871");
    expect(videoOf("https://vimeo.com/76979871/ab12cd34ef")?.url).toBe("https://player.vimeo.com/video/76979871?h=ab12cd34ef");
    expect(videoOf("https://www.tiktok.com/@a.b/video/7106594312292453675?x=1")?.url).toBe("https://www.tiktok.com/@a.b/video/7106594312292453675");
    for (const a of ["reel/DhAPVrixVgE/?fqnt=x", "reels/DhAPVrixVgE/", "ggamang.zip/reel/DhAPVrixVgE/"]) expect(videoOf(`https://www.instagram.com/${a}`)).toMatchObject({ url: "https://www.instagram.com/reel/DhAPVrixVgE/", only: true });
  });
  it("leaves every other page whole", () => {
    for (const a of ["https://www.youtube.com/@blender", "https://www.instagram.com/p/DhAPVrixVgE/", "https://www.instagram.com/someone/", "https://www.instagram.com/reels/", "https://www.instagram.com/reels/audio/123456789/", "https://vimeo.com/channels/staffpicks", "https://www.tiktok.com/@a", "https://example.com/reel/DhAPVrixVgE", "nonsense"]) expect(videoOf(a), a).toBeNull();
  });
});
