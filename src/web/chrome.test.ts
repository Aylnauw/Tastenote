import { expect, test } from "vitest";
import { chromeError, copiedText, onSite, siteRows } from "./chrome";

const sites = [{ site: "bank.example", cookies: 2 }, { site: "reddit.com", cookies: 9 }, { site: "x.com", cookies: 4 }];

test("a page is on its site, and not on one whose name only ends the same", () => {
  expect(onSite("https://www.reddit.com/r/design", "reddit.com")).toBe(true);
  expect(onSite("https://x.com/a", "x.com")).toBe(true);
  expect(onSite("https://netflix.com", "x.com")).toBe(false);
  expect(onSite("not an address", "x.com")).toBe(false);
});

test("sites the boards link to come first; typing narrows them", () => {
  expect(siteRows(sites, ["https://old.reddit.com/a", "https://netflix.com"], "").map((r) => [r.site, r.used])).toEqual([["reddit.com", true], ["bank.example", false], ["x.com", false]]);
  expect(siteRows(sites, [], " X.com ").map((r) => r.site)).toEqual(["x.com"]);
  expect(siteRows(sites, [], "x.com", new Set(["bank.example"])).map((r) => r.site)).toEqual(["x.com", "bank.example"]);
});

test("what happened is said plainly", () => {
  expect(copiedText({ sites: 1, cookies: 1, unread: 0 })).toBe("Copied 1 cookie from 1 site.");
  expect(copiedText({ sites: 2, cookies: 12, unread: 3 })).toBe("Copied 12 cookies from 2 sites. 3 cookies couldn't be read.");
  expect(copiedText({ sites: 1, cookies: 0, unread: 3 })).toBe("No cookies could be copied.");
  expect(chromeError("denied")).toContain("nothing was copied");
});
