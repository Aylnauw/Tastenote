import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : [join(dir, f.name)]));
const all = files("src");
const sheets = all.filter((f) => f.endsWith(".css") && !f.endsWith("tokens.css")).map((f) => ({ f, css: readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "") }));
const tokens = readFileSync("src/tokens.css", "utf8");
const gray = (name: string) => Number(new RegExp(`${name}: oklch\\(([\\d.]+) 0 0\\)`).exec(tokens)![1]) ** 3;
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

describe("tokens", () => {
  it("holds every color: at most 15 values stand elsewhere, the named note and board colors aside", () => {
    const code = all.filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f) && !f.endsWith("boardColor.ts")).map((f) => readFileSync(f, "utf8"));
    const found = new Set([...sheets.map((s) => s.css), ...code].flatMap((s) => s.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?=[;"' )])/g) ?? []).map((c) => c.toLowerCase()));
    expect([...found].length).toBeLessThanOrEqual(15);
    expect(sheets.filter((s) => /#[0-9a-fA-F]{3,6}\b|rgba?\(|oklch\(/.test(s.css)).map((s) => s.f)).toEqual([]);
  });

  it("names only tokens that exist", () => {
    const own = new Set([tokens, ...sheets.map((s) => s.css)].flatMap((s) => [...s.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1])));
    const set = new Set(all.filter((f) => /\.tsx?$/.test(f)).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/["'`](--[a-z0-9-]+)["'`]/g)].map((m) => m[1])));
    const missing = sheets.flatMap((s) => [...s.css.matchAll(/var\((--[a-z0-9-]+)(,)?/g)].filter((m) => !m[2] && !own.has(m[1]) && !set.has(m[1])).map((m) => `${s.f} ${m[1]}`));
    expect(missing).toEqual([]);
  });

  it("keeps words readable on every surface they stand on", () => {
    for (const on of ["--canvas", "--side", "--panel", "--field", "--menu"])
      for (const words of ["--fg", "--fg-2", "--fg-3"]) expect(contrast(gray(words), gray(on)), `${words} on ${on}`).toBeGreaterThanOrEqual(4.5);
  });

  it("makes each surface lighter than the one it lies on", () => {
    const up = ["--canvas", "--side", "--panel", "--field", "--menu", "--chip"].map(gray);
    expect(up).toEqual([...up].sort((a, b) => a - b));
  });

  it("has two shadows and three corners", () => {
    expect(tokens.match(/--shadow-\d:/g)).toHaveLength(2);
    expect(tokens.match(/--r-[a-z]:/g)).toHaveLength(3);
    const loose = sheets.flatMap((s) => [...s.css.matchAll(/border-radius: ([\d.]+)px;/g)].filter((m) => Number(m[1]) > 3 && m[1] !== "13.5").map((m) => `${s.f} ${m[0]}`));
    expect(loose).toEqual([]);
  });

  it("takes every duration and curve from the tokens, and stands still in one place under reduced motion", () => {
    for (const { f, css } of sheets) {
      expect(css, f).not.toMatch(/ease-in|ease-out|cubic-bezier|prefers-reduced-motion/);
      for (const [rule] of css.matchAll(/(?:transition|animation): [^;}]*/g)) {
        if (/: none/.test(rule)) continue;
        expect(rule, f).toMatch(/var\(--(dur-|t-control)/);
        if (rule.startsWith("animation")) expect(rule, f).not.toMatch(/--spring\b(?!\))|var\(--spring\)/); // WebKit sticks, see tokens.css
        expect(rule, f).not.toMatch(/(?<!-)\bease\b/);
        if (/\blinear\b/.test(rule)) expect(css.slice(0, css.indexOf(rule)).split("}").pop(), f).toMatch(/\.tx-bar/); // a progress bar
      }
      // How far things move is the tokens' to say, or reduced motion could not stop it.
      expect(css, f).not.toMatch(/--rise: -/);
      expect(css, f).not.toMatch(/:active \{[^}]*transform: scale/);
    }
  });
});
