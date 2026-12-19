// Copies the Pyodide runtime (Python in WebAssembly) from node_modules into public/, so the app
// serves it itself: no CDN, and code running keeps working offline after the first load.
// Runs on `npm install` / `npm ci` (postinstall) and before `dev` and `build`.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "node_modules", "pyodide");
/** Only what loading the interpreter and the standard library needs. */
export const PYODIDE_FILES = [
  "pyodide.mjs",
  "pyodide.asm.mjs",
  "pyodide.asm.wasm",
  "python_stdlib.zip",
  "pyodide-lock.json",
];

if (!existsSync(source)) {
  console.warn("copy-pyodide: pyodide is not installed; skipping.");
  process.exit(0);
}
const { version } = JSON.parse(readFileSync(path.join(source, "package.json"), "utf8"));
const base = path.join(root, "public", "runner", "pyodide");
const target = path.join(base, version);

// Old versions are removed so public/ holds one runtime only.
if (existsSync(base)) {
  for (const entry of readdirSync(base)) {
    if (entry !== version) rmSync(path.join(base, entry), { recursive: true, force: true });
  }
}
mkdirSync(target, { recursive: true });
for (const file of PYODIDE_FILES) copyFileSync(path.join(source, file), path.join(target, file));
console.log(`copy-pyodide: Pyodide ${version} → public/runner/pyodide/${version}/`);
