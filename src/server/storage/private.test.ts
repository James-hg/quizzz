import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

describe("stored files are not web-reachable", () => {
  it("serves only the code-runner files from public/, never anything users upload", () => {
    // public/ is for the runner's workers, Pyodide and the C compiler. Uploads live in STORAGE_DIR.
    const publicDir = path.join(root, "public");
    const entries = existsSync(publicDir) ? readdirSync(publicDir) : [];
    expect(entries.filter((name) => name !== "runner")).toEqual([]);
    const runnerDir = path.join(publicDir, "runner");
    const runner = existsSync(runnerDir) ? readdirSync(runnerDir) : [];
    const served = [
      "js-worker.js",
      "python-worker.js",
      "c-compile-worker.js",
      "c-run-worker.js",
      "pyodide",
      "clang",
    ];
    expect(runner.filter((name) => !served.includes(name))).toEqual([]);
  });

  it("defaults STORAGE_DIR outside the app source and gitignores it", () => {
    const example = readFileSync(path.join(root, ".env.example"), "utf8");
    expect(example).toMatch(/^STORAGE_DIR=\.\/storage$/m);
    const ignore = readFileSync(path.join(root, ".gitignore"), "utf8");
    expect(ignore).toMatch(/^\/storage\/$/m);
  });

  it("exposes no API route under a storage path", () => {
    expect(existsSync(path.join(root, "src/app/storage"))).toBe(false);
    expect(existsSync(path.join(root, "src/app/api/storage"))).toBe(false);
  });
});
