import { describe, expect, it } from "vitest";
import { headingAt, headingsIn, linkMention, mentionsIn, unlinked } from "./mentions";
import { buildWiki } from "./wiki";

describe("headings", () => {
  const t = "# T\n\n## Rhythm & `rest`\n```\n# no\n```\n### [[a|쉼]] 표\n##\n";
  it("lists them as they read, outside code", () => expect(headingsIn(t).map((h) => [h.level, h.text])).toEqual([[1, "T"], [2, "Rhythm & rest"], [3, "쉼 표"]]));
  it("finds the one a link names", () => {
    expect(headingAt(t, "rhythm & rest")?.at).toBe(5);
    expect(headingAt(t, "Rhythm-rest")?.at).toBe(5);
    expect(headingAt(t, "T#쉼 표")?.level).toBe(3);
    expect(headingAt(t, "nothing")).toBeNull();
    expect(headingAt(t, "&")).toBeNull();
  });
});

const said = (t: string, name = "Type-in-motion", title = "Type in motion") => mentionsIn(t, name, title).map((m) => t.slice(m.from, m.to));

describe("mentions", () => {
  it("finds the name, with spaces or not, in any case", () => expect(said("- see type in motion, Type-in-motion")).toEqual(["type in motion", "Type-in-motion"]));
  it("leaves links, code, addresses, files and parts of words alone", () => {
    for (const t of ["[[Type-in-motion]]", "[[x|Type in motion]]", "`Type-in-motion`", "```\nType-in-motion\n```", "wiki/a/Type-in-motion.md", "https://x.dev/Type-in-motion", "[Type in motion](https://x.dev)", "Type-in-motions", "pre-Type-in-motion", "# Type in motion"]) expect(said(t), t).toEqual([]);
  });
  it("takes a Korean name with its ending, not inside a longer word", () => {
    expect(said("색-보정은 나중에", "색-보정", "색 보정")).toEqual(["색-보정"]);
    expect(said("암색 보정", "색-보정", "색 보정")).toEqual([]);
  });
  it("ignores names too short to mean anything", () => expect(said("me and you", "me", "me")).toEqual([]));
  it("links the first, reading as before", () => {
    expect(linkMention("a type in motion b Type-in-motion", "Type-in-motion", "")).toBe("a [[Type-in-motion|type in motion]] b Type-in-motion");
    expect(linkMention("a Type-in-motion", "Type-in-motion", "")).toBe("a [[Type-in-motion]]");
    expect(linkMention("none", "Type-in-motion", "")).toBe("none");
  });
});

it("lists the pages that name a page and do not link to it", () => {
  const wiki = buildWiki([
    { path: "_index.md", text: "# I\nLantern" },
    { path: "log.md", text: "Lantern" },
    { path: "wiki/a/Lantern.md", text: "# Lantern\nLantern" },
    { path: "wiki/a/one.md", text: "# one\n- the Lantern film, Lantern" },
    { path: "wiki/a/two.md", text: "# two\nLantern and [[Lantern]]" },
  ]);
  expect(unlinked(wiki, "wiki/a/Lantern.md")).toEqual([{ path: "wiki/a/one.md", line: "- the Lantern film, Lantern", count: 2 }]);
  expect(unlinked(wiki, "log.md")).toEqual([]);
});

it("keeps a table's cells: only the name as it is becomes a link there", () => {
  expect(linkMention("| see color grading now | 1 |", "color-grading", "color grading")).toBe("| see color grading now | 1 |");
  expect(linkMention("| see color-grading now | 1 |", "color-grading", "color grading")).toBe("| see [[color-grading]] now | 1 |");
});
