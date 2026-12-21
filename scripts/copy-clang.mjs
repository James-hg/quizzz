// Copies the in-browser C compiler (clang and wasm-ld in WebAssembly, from the `browsercc` package)
// and its licences into public/, so the app serves it itself: no CDN. The sysroot is compressed
// here so it travels small whatever the host does.
// Runs on `npm install` / `npm ci` (postinstall) and before `dev` and `build`.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "node_modules", "browsercc");
/** Only what compiling and linking C needs. */
export const CLANG_FILES = ["clang.js", "clang.wasm", "lld.js", "lld.wasm"];

if (!existsSync(source)) {
  console.warn("copy-clang: browsercc is not installed; skipping.");
  process.exit(0);
}
const { version } = JSON.parse(readFileSync(path.join(source, "package.json"), "utf8"));
const base = path.join(root, "public", "runner", "clang");
const target = path.join(base, version);

// Old versions are removed so public/ holds one compiler only.
if (existsSync(base)) {
  for (const entry of readdirSync(base)) {
    if (entry !== version) rmSync(path.join(base, entry), { recursive: true, force: true });
  }
}
const licences = path.join(target, "LICENSES");
mkdirSync(licences, { recursive: true });
for (const file of CLANG_FILES) {
  copyFileSync(path.join(source, "dist", file), path.join(target, file));
}
writeFileSync(
  path.join(target, "sysroot.tar.gz"),
  gzipSync(readFileSync(path.join(source, "dist", "sysroot.tar")), { level: 9 }),
);
copyFileSync(path.join(source, "LICENSE"), path.join(licences, "browsercc-LICENSE.txt"));
const notices = path.join(root, "third_party", "clang-wasm");
for (const file of readdirSync(notices)) {
  copyFileSync(path.join(notices, file), path.join(licences, file));
}
console.log(`copy-clang: clang from browsercc ${version} → public/runner/clang/${version}/`);
