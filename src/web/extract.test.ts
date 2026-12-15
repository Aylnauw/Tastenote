import domino from "@mixmark-io/domino";
import { describe, expect, it } from "vitest";
import { pageMarkdown } from "./extract";

// The DOM turndown brings stands in for the browser's here; its lists lack iteration, which
// Readability uses. The built app and tests/e2e run this on WebKit's and Chrome's own parsers.
const parse = (html: string) => {
  const doc = domino.createDocument(html, true);
  const base = () => doc.querySelector("base")?.getAttribute("href") ?? "about:blank";
  Object.defineProperties(doc, { baseURI: { get: base }, documentURI: { get: base } });
  for (const list of [doc.querySelectorAll("*"), doc.getElementsByTagName("*"), doc.documentElement.childNodes]) {
    const proto = Object.getPrototypeOf(list) as { [Symbol.iterator]?: unknown };
    proto[Symbol.iterator] ??= Array.prototype[Symbol.iterator];
  }
  return doc;
};
const body = "Readable body text in sentences, with commas, like a real article. ".repeat(8);
const save = (article: string, title = "A made-up article", url = "https://a.example/posts/one") =>
  pageMarkdown({ url, title, html: `<!doctype html><html><head><title>${title}</title></head><body><nav>Home Menu</nav><article>${article}<p>${body}</p><p>${body}</p></article><footer>foot</footer></body></html>` }, parse, new Date("2026-12-14T12:00:00"));
/** Outside code, nothing that reads as an HTML tag or comment. */
const prose = (md: string) => md.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "").replace(/(`+)[\s\S]*?\1/g, "");

describe("a page's text as markdown", () => {
  it("keeps headings, lists, links and where it came from", () => {
    const md = save('<h2>Headings</h2><ul><li>하나</li><li>two</li></ul><ol><li>first</li></ol><blockquote>A quoted line.</blockquote><p>See <a href="/other?q=(1)">the other page</a> and <a href="mailto:x@a.example">mail</a>.</p>');
    expect(md.startsWith("# A made-up article\n\nSource: https://a.example/posts/one\nSaved: 2026-12-14\n\n")).toBe(true);
    expect(md).toContain("## Headings");
    expect(md).toMatch(/^-\s+하나$/m);
    expect(md).toMatch(/^1\.\s+first$/m);
    expect(md).toContain("> A quoted line.");
    expect(md).toContain("[the other page](https://a.example/other?q=%281%29)");
    expect(md).toContain("[mail](mailto:x@a.example)");
    expect(md).not.toContain("Home Menu");
  });
  it("lets no script, HTML or other kind of link through", () => {
    const md = save(
      [
        "<h2>Hostile</h2>",
        "<script>steal()</script><style>p{}</style>",
        '<img src="x" onerror="steal()" alt="pic">',
        '<iframe src="https://evil.example/"></iframe><svg><script>steal()</script></svg>',
        '<p onclick="steal()">words &lt;script&gt;alert(1)&lt;/script&gt; and &lt;img src=x onerror=alert(1)&gt; &lt;!-- c --&gt;</p>',
        '<p><a href="javascript:alert(1)">run me</a> <a href="JaVaScRiPt:alert(1)">and me</a> <a href="data:text/html,<b>x</b>">data</a> <a href="file:///etc/passwd">file</a> <a href="tauri://localhost/">app</a></p>',
        "<pre><code>```\n&lt;b&gt;in code&lt;/b&gt;\n```</code></pre>",
        "<p>use <code>&lt;div&gt;</code> here</p>",
      ].join(""),
      "A <img src=x onerror=alert(1)> title",
    );
    expect(prose(md)).not.toMatch(/(?<!\\)<[a-zA-Z!/]/);
    expect(md).not.toMatch(/steal\(\)|javascript:|data:text|file:|tauri:|!\[|onerror="/i);
    expect(md).toContain("run me");
    // The code keeps its text, fenced by more backticks than it holds.
    expect(md).toContain("````\n```\n<b>in code</b>\n```\n````");
  });
  it("keeps a short heading that sits in a box with an edit link, as wikis write them", () => {
    const section = (name: string) => `<div class="mw-heading mw-heading2"><h2 id="${name}">${name}</h2><span class="mw-editsection"><span>[</span><a href="/edit">편집</a><span>]</span></span></div><p>${body}</p>`;
    const md = save(section("역사") + section("구조"));
    expect(md).toContain("## 역사");
    expect(md).toContain("## 구조");
    expect(md).not.toContain("편집");
  });
  it("drops the backticks of code in a link's words", () => {
    expect(save('<p><a href="/g"><code>grid-auto-flow</code></a></p>')).toContain("[grid-auto-flow](https://a.example/g)");
  });
  it("writes footnote marks as words, and no square brackets inside a link", () => {
    const md = save('<p>Words<a href="#cite-1">[1]</a><a href="/posts/one#cite-2">[2]</a> and <a href="/x">see [3]</a>.</p>');
    expect(md).toContain("Words\\[1\\]\\[2\\]");
    expect(md).toContain("[see (3)](https://a.example/x)");
  });
  it("shows a Korean source address as Korean", () => {
    const md = save("<p>x</p>", "T", "https://ko.wikipedia.org/wiki/%ED%95%9C%EA%B8%80?q=a%20b");
    expect(md).toContain("Source: https://ko.wikipedia.org/wiki/한글?q=a%20b\n");
  });
  it("leaves no tag-like characters in a mail link", () => {
    expect(save('<p><a href="mailto:&lt;b&gt;@a.example">mail</a></p>')).not.toMatch(/\]\([^)]*[<>]/);
  });
  it("takes the whole body when no article stands out", () => {
    const md = pageMarkdown({ url: "https://a.example/", title: "Short", html: "<html><body><p>Only a few words.</p><script>x()</script></body></html>" }, parse);
    expect(md).toContain("Only a few words.");
    expect(md).not.toContain("x()");
  });
  it("says so when there is no text", () => {
    expect(() => pageMarkdown({ url: "https://a.example/", title: "Empty", html: "<html><body><img src=x></body></html>" }, parse)).toThrow("This page has no text to save.");
  });
});
