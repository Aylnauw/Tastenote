// Runs in a page that is on the board for its video (live.rs): shows the video alone, over the whole view.
// The page's own parts are hidden, not removed, so its scripts go on playing the video.
(() => {
  const WAIT = 10000;
  const css = new CSSStyleSheet();
  css.replaceSync(`
html[data-tn-only], html[data-tn-only] body { background: #000 !important; overflow: hidden !important; }
html[data-tn-only] * { visibility: hidden !important; }
html[data-tn-only] [data-tn-up] { transform: none !important; translate: none !important; scale: none !important; rotate: none !important; filter: none !important; backdrop-filter: none !important; perspective: none !important; contain: none !important; container-type: normal !important; content-visibility: visible !important; will-change: auto !important; clip-path: none !important; mask: none !important; opacity: 1 !important; overflow: visible !important; }
html[data-tn-only] video[data-tn-video] { visibility: visible !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; min-width: 0 !important; min-height: 0 !important; max-width: none !important; max-height: none !important; margin: 0 !important; transform: none !important; opacity: 1 !important; object-fit: contain !important; background: #000 !important; z-index: 2147483647 !important; pointer-events: auto !important; }`);
  const start = Date.now();
  let video = null;
  const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };
  const look = () => {
    const root = document.documentElement;
    if (!root) return;
    if (!document.adoptedStyleSheets.includes(css)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, css];
    if (!video?.isConnected) {
      video = [...document.querySelectorAll("video")].filter((v) => area(v) > 10000).sort((a, b) => area(b) - area(a))[0] ?? null;
    }
    // No video: the page itself says why (it is gone, or asks to sign in).
    root.toggleAttribute("data-tn-only", !!video || Date.now() - start < WAIT);
    for (const el of document.querySelectorAll("[data-tn-up], [data-tn-video]")) if (!video || (el !== video && !el.contains(video))) { el.removeAttribute("data-tn-up"); el.removeAttribute("data-tn-video"); }
    if (!video) return;
    if (!video.controls) video.controls = true;
    video.setAttribute("data-tn-video", "");
    for (let e = video.parentElement; e && e !== root; e = e.parentElement) if (!e.hasAttribute("data-tn-up")) e.setAttribute("data-tn-up", "");
  };
  look();
  setInterval(look, 250);
})();
