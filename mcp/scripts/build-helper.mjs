// Compiles the Swift helpers. The picture and speech helpers sit next to the bundled server; the one
// that downloads a language is the app's alone. Needs the Xcode command line tools, as the app's build does.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
import { mkdirSync } from "node:fs";

// Without a target a program only starts on the macOS it was built on.
const arch = process.arch === "arm64" ? "arm64" : "x86_64";
const compile = (source, out, min) =>
  execFileSync("swiftc", ["-O", "-suppress-warnings", "-parse-as-library", "-target", `${arch}-apple-macos${min}`, source, "-o", out], { stdio: "inherit" });
const own = join(root, "..", "src-tauri", "helper");
mkdirSync(join(own, "out"), { recursive: true });
compile(join(root, "helper", "speech.swift"), join(root, "dist", "tastenote-speech"), "12.0");
compile(join(own, "get-speech.swift"), join(own, "out", "tastenote-speech-get"), "12.0");
execFileSync("swiftc", ["-O", "-suppress-warnings", "-target", `${arch}-apple-macos11.0`, join(root, "helper", "picture.swift"), "-o", join(root, "dist", "tastenote-frame")], { stdio: "inherit" });
execFileSync("swiftc", ["-O", "-suppress-warnings", "-target", `${arch}-apple-macos11.0`, join(root, "helper", "look.swift"), "-o", join(root, "dist", "tastenote-look")], { stdio: "inherit" });
