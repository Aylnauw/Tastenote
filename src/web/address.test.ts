import { describe, expect, it } from "vitest";
import { samePage, siteOf } from "./address";

describe("addresses", () => {
  it("is the same page whatever the #part or a last slash", () => {
    expect(samePage("https://a.example/x", "https://a.example/x/")).toBe(true);
    expect(samePage("https://a.example/x#part", "https://A.example/x")).toBe(true);
    expect(samePage("https://a.example/x?p=1", "https://a.example/x?p=2")).toBe(false);
    expect(samePage("https://a.example/x", "http://a.example/x")).toBe(false);
    expect(samePage("not an address", "not an address")).toBe(false);
  });
  it("names the site without www", () => {
    expect(siteOf("https://www.a.example/x/y")).toBe("a.example");
    expect(siteOf("nonsense")).toBe("nonsense");
  });
});
