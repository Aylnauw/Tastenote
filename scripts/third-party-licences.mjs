// Writes THIRD_PARTY_LICENCES.txt: every package that ends up in the app, with its licence text.
// Run after a dependency changes: node scripts/third-party-licences.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const isLicence = (f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && !/\.(js|ts|json|rs)$/i.test(f);
const texts = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && isLicence(f.name))
    .map((f) => readFileSync(join(dir, f.name), "utf8").replace(/\r\n/g, "\n").trim())
    .filter(Boolean);

/** The packages a lock file installs for the app itself, not for building or testing it. */
function npmPackages(dir) {
  const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
  return Object.entries(lock.packages)
    .filter(([path, p]) => path && !p.dev && !p.devOptional && existsSync(join(dir, path)))
    .map(([path, p]) => {
      const own = JSON.parse(readFileSync(join(dir, path, "package.json"), "utf8"));
      const repo = typeof own.repository === "string" ? own.repository : own.repository?.url;
      return { name: path.split("node_modules/").pop(), version: p.version, licence: p.license ?? own.license, repo, texts: texts(join(dir, path)) };
    });
}

/** The crates built into the app on a Mac. */
function crates() {
  const cwd = join(root, "src-tauri");
  const cargo = (...args) => execFileSync("cargo", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
  const used = new Set(
    cargo("tree", "--target", "aarch64-apple-darwin", "-e", "normal", "--prefix", "none", "--format", "{p}")
      .split("\n").map((l) => l.split(" ").slice(0, 2).join(" ")),
  );
  return JSON.parse(cargo("metadata", "--format-version", "1")).packages
    .filter((p) => p.source && used.has(`${p.name} v${p.version}`))
    .map((p) => ({ name: p.name, version: p.version, licence: p.license, repo: p.repository, texts: texts(dirname(p.manifest_path)) }));
}

const all = new Map();
for (const p of [...npmPackages(root), ...npmPackages(join(root, "mcp")), ...crates()]) all.set(`${p.name} ${p.version}`, p);
const packages = [...all.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
const url = (r) => (r ?? "").replace(/^git\+/, "").replace(/\.git$/, "");

const byText = new Map();
for (const p of packages) for (const t of p.texts) byText.set(t, [...(byText.get(t) ?? []), `${p.name} ${p.version}`]);

const line = "-".repeat(80);
writeFileSync(
  join(root, "THIRD_PARTY_LICENCES.txt"),
  [
    "Tastenote is made with the packages below. Each keeps its own licence. The source of every",
    "package, those under MPL-2.0 included, is at the address beside it.",
    "Made by scripts/third-party-licences.mjs.",
    "",
    ...packages.map((p) => `${p.name} ${p.version} (${p.licence ?? "see its text"}) ${url(p.repo)}`.trim()),
    ...[...byText].flatMap(([text, names]) => ["", line, names.join(", "), line, "", text]),
    "",
  ].join("\n"),
);
const bare = packages.filter((p) => !p.texts.length);
console.log(`${packages.length} packages, ${byText.size} licence texts. No text in the package itself: ${bare.length}`);
for (const p of bare) console.log(`  ${p.name} ${p.version} (${p.licence}) ${url(p.repo)}`);
