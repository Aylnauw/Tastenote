// Sites whose own page makes a poor picture (a sign-in wall, a player that has not started, an endless
// feed): where they show one post or video cleanest, and what to take of it. Nobody has to be signed in.

/** What web.rs loads out of sight. `script`: an async function's body, run in that page; see `part`. */
export type Shot = { url: string; w: number; h: number; script: string };

/** A picture is never taller than this many times its width. */
const TALLEST = 1.35;

const HELPERS = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = f(); if (v) return v; } return null; };
const pictures = (el) => Promise.race([Promise.all([...el.querySelectorAll("img")].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; }))), sleep(2500)]);
const alone = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) for (const other of e.parentElement?.children ?? []) if (other !== e) other.style.setProperty("visibility", "hidden", "important"); };
const part = (el, title) => { const r = el.getBoundingClientRect(); return JSON.stringify({ title, rect: { x: r.x, y: r.y, w: r.width, h: Math.min(r.height, r.width * ${TALLEST}) } }); };
`;

/**
 * The page is a site's answer about a video (oEmbed JSON): its still is drawn instead, in the video's shape.
 * The first of `stills` that is a real picture is used; YouTube answers a missing size with a 120 px blank.
 */
const still = (stills: string[], ar: number) => `${HELPERS}
let about; try { about = JSON.parse(document.body.innerText); } catch { return ""; }
const img = new Image();
img.style.cssText = "position:fixed;left:0;top:0;width:100vw;height:" + (${ar} * 100) + "vw;object-fit:cover";
for (const src of [...${JSON.stringify(stills)}, about.thumbnail_url]) {
  if (!src) continue;
  await Promise.race([new Promise((r) => { img.onload = img.onerror = r; img.src = src; }), sleep(3000)]);
  if (img.naturalWidth > 120) { document.body.replaceChildren(img); await sleep(150); return part(img, about.title || ""); }
}
return "";`;

const url = (s: string): URL | null => {
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
};
const hostOf = (u: URL) => u.hostname.replace(/^(www|m|mobile|old|new|music)\./, "");

/** The YouTube video an address is of. */
export function youtubeOf(address: string): { id: string; short: boolean; start: number } | null {
  const u = url(address);
  if (!u) return null;
  const host = hostOf(u);
  const [, first, second] = u.pathname.split("/");
  const short = first === "shorts";
  const id = host === "youtu.be" ? first : host !== "youtube.com" && host !== "youtube-nocookie.com" ? null : first === "watch" ? u.searchParams.get("v") : short || first === "live" || first === "embed" ? second : null;
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const t = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(u.searchParams.get("t") ?? u.searchParams.get("start") ?? "");
  return { id, short, start: t ? Number(t[1] ?? 0) * 3600 + Number(t[2] ?? 0) * 60 + Number(t[3] ?? 0) : 0 };
}

/** The player that takes the picture's place once Play is pressed. */
export function playerOf(address: string): string | null {
  const v = youtubeOf(address);
  return v && `https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&playsinline=1&rel=0${v.start ? `&start=${v.start}` : ""}`;
}

/** `only`: it is the site's whole page, and the app shows its video alone (only_video.js). */
export type Video = { url: string; w: number; h: number; only?: true };
const FLAT = { w: 800, h: 450 };
const TALL = { w: 360, h: 640 };
/** What shows the video of `address` and nothing else, and how big it opens; null when it is not a video's address. */
export function videoOf(address: string): Video | null {
  const v = youtubeOf(address);
  if (v) return { url: `https://www.youtube.com/embed/${v.id}?playsinline=1&rel=0${v.start ? `&start=${v.start}` : ""}`, ...(v.short ? TALL : FLAT) };
  const u = url(address);
  if (!u) return null;
  const host = hostOf(u);
  // An unlisted video has a second part, without which it does not play.
  const vimeo = /^\/(\d+)(?:\/(\w+))?\/?$/.exec(u.pathname);
  if (host === "vimeo.com" && vimeo) return { url: `https://player.vimeo.com/video/${vimeo[1]}${vimeo[2] ? `?h=${vimeo[2]}` : ""}`, ...FLAT };
  // The players of these two often only lead to their site, so the video's own page it is.
  const clip = /^\/@[^/]+\/video\/\d+/.exec(u.pathname);
  if (host === "tiktok.com" && clip) return { url: `https://www.tiktok.com${clip[0]}`, ...TALL, only: true };
  const reel = /^\/(?:[^/]+\/)?(?:reels?|tv)\/([\w-]{6,})/.exec(u.pathname);
  if (host === "instagram.com" && reel) return { url: `https://www.instagram.com/reel/${reel[1]}/`, ...TALL, only: true };
  return null;
}

/** Where to take the picture of `address` from; null: the page itself will do. */
export function shotOf(address: string): Shot | null {
  const u = url(address);
  if (!u) return null;
  const host = hostOf(u);
  const v = youtubeOf(address);
  if (v) {
    const about = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${v.id}`)}`;
    const size = (name: string) => `https://i.ytimg.com/vi/${v.id}/${name}.jpg`;
    return v.short ? { url: about, w: 540, h: 960, script: still([size("oardefault")], 16 / 9) } : { url: about, w: 960, h: 600, script: still([size("maxresdefault"), size("hqdefault")], 9 / 16) };
  }
  if (host === "vimeo.com" && /^\/\d+/.test(u.pathname)) return { url: `https://vimeo.com/api/oembed.json?width=960&url=${encodeURIComponent(address)}`, w: 960, h: 600, script: still([], 9 / 16) };
  const clip = /^\/(@[^/]+)\/video\/(\d+)/.exec(u.pathname);
  if (host === "tiktok.com" && clip) {
    return {
      url: address,
      w: 1280,
      h: 900,
      script: `${HELPERS}
const find = () => [...document.querySelectorAll("video, img")].find((e) => { const r = e.getBoundingClientRect(); return r.height > 400 && r.height > r.width && r.top > -5 && r.top < 200; });
const seen = await until(find, 7000);
if (!seen) return "";
await sleep(1200);
return part(find() || seen, ${JSON.stringify(`${clip[1]} on TikTok`)});`,
    };
  }
  const post = /^\/[^/]+\/status(?:es)?\/(\d+)/.exec(u.pathname);
  if ((host === "x.com" || host === "twitter.com") && post) {
    return {
      url: `https://platform.twitter.com/embed/Tweet.html?id=${post[1]}&theme=dark&dnt=true`,
      w: 550,
      h: 1000,
      script: `${HELPERS}
const post = await until(() => document.querySelector("#app article"), 7000);
if (!post) return "";
await pictures(post); await sleep(700);
document.documentElement.style.background = document.body.style.background = getComputedStyle(post).backgroundColor;
await sleep(100);
const said = (post.querySelector('[data-testid="tweetText"], [lang]')?.innerText || "").trim();
const who = ((post.innerText.match(/@\\w+/) || [])[0]) || "X";
return part(post, said ? who + ": " + said : "Post by " + who);`,
    };
  }
  if (host === "reddit.com" && /^\/(r|user)\/[^/]+\/(comments|s)\//.test(u.pathname)) {
    return {
      url: address.replace(/\/\/(old|new|m)\.reddit/, "//www.reddit"),
      w: 640,
      h: 1000,
      script: `${HELPERS}
const post = await until(() => document.querySelector("shreddit-post"), 7000);
if (!post) return "";
scrollTo(0, 0);
await pictures(post); await sleep(500);
// A sign-in box may lie over the post.
alone(post); await sleep(100);
return part(post, post.getAttribute("post-title") || document.title);`,
    };
  }
  const gram = /^\/(?:[^/]+\/)?(p|reel|tv)\/([\w-]+)/.exec(u.pathname);
  if (host === "instagram.com" && gram) {
    return {
      url: `https://www.instagram.com/${gram[1]}/${gram[2]}/embed/`,
      w: 480,
      h: 900,
      script: `${HELPERS}
const post = await until(() => document.querySelector(".Embed"), 6000);
if (!post || !post.querySelector("img")) return "";
await pictures(post); await sleep(200);
const who = (post.querySelector(".UsernameText")?.textContent || "").trim();
return part(post, who ? "@" + who + " on Instagram" : "Instagram");`,
    };
  }
  return null;
}

/** Pages that are a step on the way, not something to keep: signing in, paying, proving you are human. */
export function worthKeeping(address: string): boolean {
  const u = url(address);
  if (!u) return false;
  return !/^(accounts?|login|auth|signin|sso|checkout|consent)\./i.test(u.hostname) && !/\/(log-?in|sign-?(in|up|out)|log-?out|oauth2?|auth|sso|register|checkout|cart|consent|captcha|challenge|password|account|settings|i\/flow)(\/|\.|$)/i.test(u.pathname);
}
