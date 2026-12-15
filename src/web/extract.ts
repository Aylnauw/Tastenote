// The main text of a page as plain markdown: headings, lists, links and the source address. The HTML
// comes from a web page, so nothing of it is kept as HTML: it is parsed without running or loading
// anything, images and scripts are dropped, and a "<" in the words is written "\<".

import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";
import { today } from "../ingest/rules";

const LINKS = new Set(["http:", "https:", "mailto:"]);
const DROPPED = ["img", "picture", "video", "audio", "source", "iframe", "object", "embed", "script", "style", "noscript", "template", "svg", "canvas", "form", "input", "button", "select", "textarea"];

/** An address with its non-Latin letters as letters ("/wiki/한글"); everything else stays encoded. */
const readable = (href: string) => href.replace(/(%[89a-f][0-9a-f])+/gi, (run) => {
  try {
    return decodeURIComponent(run);
  } catch {
    return run;
  }
});

const inBrowser = (html: string) => new DOMParser().parseFromString(html, "text/html");

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/**
 * A wiki puts each heading in a box with an "edit" link. Readability takes a box with a short heading
 * ("역사") for a list of links and drops it, so such a box is replaced by its heading.
 */
function bareHeadings(doc: Document) {
  for (const heading of Array.from(doc.querySelectorAll(HEADINGS))) {
    const box = heading.parentElement;
    if (!box || box.nodeName !== "DIV" || box.querySelectorAll(HEADINGS).length !== 1 || box.querySelector("p, ul, ol, table, pre, img")) continue;
    const besides = (box.textContent ?? "").replace(heading.textContent ?? "", "").trim();
    if (besides.length <= 20) box.parentNode!.replaceChild(heading, box);
  }
}

/** `url`, `title` and `html` as the page gave them. Throws when there is no text in it. */
export function pageMarkdown(page: { url: string; title: string; html: string }, parse: (html: string) => Document = inBrowser, now?: Date): string {
  // The parsed page must resolve its links against its own address, not against Tastenote's.
  const read = () => {
    const doc = parse(page.html);
    for (const old of Array.from(doc.querySelectorAll("base"))) old.remove();
    const base = doc.createElement("base");
    base.setAttribute("href", new URL(page.url).href);
    doc.head.insertBefore(base, doc.head.firstChild);
    bareHeadings(doc);
    return doc;
  };
  // Readability takes the document apart, so the fallback below parses again.
  const article = new Readability(read()).parse();
  const content = article?.content?.trim() ? article.content : (read().body?.innerHTML ?? "");
  const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
  const escape = turndown.escape.bind(turndown);
  turndown.escape = (text) => escape(text).replace(/</g, "\\<");
  // A rule of our own: turndown's remove() comes after its own rules, so an image would stay.
  turndown.addRule("dropped", { filter: (node) => DROPPED.includes(node.nodeName.toLowerCase()), replacement: () => "" });
  turndown.addRule("links", {
    filter: "a",
    replacement(text, node) {
      // Code marks inside a link make it unreadable in Tastenote; the words stay.
      const words = text.replace(/`/g, "").trim();
      const href = node.getAttribute("href");
      if (!words || !href) return text;
      try {
        const to = new URL(href, page.url);
        if (!LINKS.has(to.protocol)) return text;
        // A jump within the page (a footnote mark) leads nowhere in the saved text.
        if (to.hash && to.href.split("#")[0] === new URL(page.url).href.split("#")[0]) return text;
        // Square brackets inside a link's words would hide the link in Tastenote's reader.
        return `[${words.replace(/\\\[/g, "(").replace(/\\\]/g, ")")}](${to.href.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/</g, "%3C").replace(/>/g, "%3E")})`;
      } catch {
        return text;
      }
    },
  });
  const body = turndown.turndown(content).trim();
  if (!body) throw new Error("This page has no text to save.");
  const title = (article?.title || page.title || page.url).replace(/[\p{Cc}\s]+/gu, " ").trim();
  return `# ${turndown.escape(title)}\n\nSource: ${readable(new URL(page.url).href)}\nSaved: ${today(now)}\n\n${body}\n`;
}
