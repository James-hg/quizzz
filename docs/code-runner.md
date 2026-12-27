# In-browser code runner

Students run Python, JavaScript and C in their own browser. **Nothing runs on the server**, and a
browser-run result is practice evidence only ("self-checked"): it never feeds scored evidence, exam
mode or the review scheduler. Java and C++ are not runnable (see the end of this page).

## How it works

- `src/lib/runner/` is the client-only module: `browserRunner().run({ language, code, tests, limits, signal })`
  returns one result per test (`status`, `stdout`, `stderr`, `returnValue`, `truncated`, `durationMs`).
- A test is either `io` (run the whole program with some `stdin`) or `call` (run the program, then call a
  function with JSON arguments and read its return value as JSON).
- **Python** (`public/runner/python-worker.js`): one worker that loads Pyodide once; each test gets fresh
  globals and new `sys.stdin`, `sys.stdout` and `sys.stderr`. `input()` reads the test's stdin. Output is
  kept byte for byte, with or without a final newline.
  A program is run as `__main__`, as with `python main.py`, so code under `if __name__ == "__main__":`
  runs, in Try code and in `io` tests. For a `call` test the program is loaded as a module named `main`,
  so guarded code does not run. Either module is in `sys.modules` for that run only, which is where
  `dataclasses`, type hints and `pickle` look for the program's classes.
  The interpreter itself is not restarted between runs, so **changes to imported modules and builtins
  carry over** (`import math; math.pi = 3` is still 3 in the next run) until the page is reloaded, or a
  run is stopped or hits the time limit. Restarting Python for every test would add its start-up time to
  each one.
  `exit()`, `quit()` and `sys.exit()` end the program: with no code or code 0 it is a normal end,
  otherwise the exit code or message is shown as an error. A function-call test fails if the program
  exits before the function returns.
- **JavaScript** (`public/runner/js-worker.js`): a new worker per test. `input()` / `prompt()` /
  `readline()` read the test's stdin, one line per call. `console.log` is captured and writes values as
  Node does (`[ 1, 2 ]`, `Map(1) { 'a' => 1 }`, `NaN`), without stack traces for errors. A run lasts until
  its promises have settled and no `setTimeout` or `setInterval` is pending. Errors thrown later are
  errors. A program still waiting just before the time limit is stopped with what it printed; a loop that
  never ends is stopped from outside, and its output is lost.
- **C** (`public/runner/c-compile-worker.js` and `c-run-worker.js`): see "C" below. C has `io` tests only.
- Compare results with `outputMatches` (`exact`, `trimmed`, `float`) and `returnMatches`.
- The **Try code** page (`/try`) is a scratchpad that uses the same runner.

## Limits and safety

| Limit | Value | Where |
|---|---|---|
| Time per test | 5 s (default), then the run is stopped (see JavaScript above for waiting programs); compiling C has its own 30 s | `exchange()` in `runner.ts` |
| Output per test | 20 000 characters, then the run stops with "Output limit reached" | the workers |
| Stop button | aborts the run and terminates the worker | `AbortSignal` |
| First load | 60 s to load Python and 180 s to load the C compiler before giving up | `LOAD_TIMEOUT_MS`, `C_LOAD_TIMEOUT_MS` |

- **No network.** Each worker gets its own `Content-Security-Policy` from `next.config.ts` (a worker follows
  the policy sent with its script): the JavaScript worker has `default-src 'none'`, so it can make no
  request at all; the Python worker may only load files from this site. On top of that both workers replace
  `fetch`, `XMLHttpRequest`, `WebSocket`, `Worker`, `importScripts`, `indexedDB`, `caches` and similar on the
  global **and its prototypes** before student code runs (so `WorkerGlobalScope.prototype.fetch` and Python's
  `import js` routes are blocked too). Checked by hand in a browser: fetch, XHR, WebSocket, nested worker and
  dynamic `import()` from both languages made no request to the server.
- **No server code.** Imported or model-generated code is never run on the server.
- A student's code runs inside a worker, with no access to the page, its cookies or the DOM.
- Runaway memory is not capped by the browser for a worker; a runaway allocation is stopped by the time limit
  (or the tab). Treat this as practice help, not a security boundary against a determined student attacking
  their own browser.

## Pyodide (Python)

| | |
|---|---|
| Package | `pyodide` **314.0.8** on npm (pinned), Python 3.14.2 |
| Licence | MPL-2.0 (the runtime files are copied unmodified, so the licence applies to those files only) |
| Size | about 13 MB unpacked; the files the app serves are `pyodide.asm.wasm` (9.6 MB), `python_stdlib.zip` (2.5 MB), `pyodide.asm.mjs` (1.2 MB), `pyodide.mjs`, `pyodide-lock.json` |
| Hosting | **Self-hosted.** `scripts/copy-pyodide.mjs` copies those files from `node_modules` into `public/runner/pyodide/<version>/` on `npm install`, before `dev` and before `build`. The folder is git-ignored. No CDN and no paid service. |
| Caching | `/runner/pyodide/*` is served with `Cache-Control: public, max-age=31536000, immutable` (the path holds the version, so it never changes). The two workers are `no-cache`. After the first load it works offline. |
| Startup | measured on a developer laptop, local server: Python ready and first program finished in about 1.4 s (cold, wasm compiled), a few milliseconds per run afterwards. Expect longer on a phone or a slow connection (about 13 MB the first time). |
| Upgrading | change the pinned version in `package.json` and `PYODIDE_VERSION` in `src/lib/runner/runner.ts` (a unit test checks they match). |

Packages from PyPI (`micropip`, numpy and so on) are **not** loaded: the lock file is served but the
network is blocked. Exercises use the standard library only.

## C

Enabled on 2026-12-21 on the owner's decision.

| | |
|---|---|
| Package | [`browsercc`](https://github.com/BertalanD/browsercc) **0.1.1** on npm (pinned): clang and lld from LLVM 20.1.2 with the wasi-sdk 25 sysroot |
| Licences | `third_party/clang-wasm/`, published with the files at `/runner/clang/<version>/LICENSES/` |
| Hosting | Self-hosted. `scripts/copy-clang.mjs` copies `clang` and `lld` into `public/runner/clang/<version>/` and compresses the sysroot, at the same times as Pyodide. The folder is git-ignored. |
| Size | 72 MB of files; about 30 MB downloaded with gzip, 26 MB with brotli, the first time |
| Upgrading | change the version in `package.json` and `CLANG_VERSION` in `src/lib/runner/runner.ts` (a unit test checks they match), then check the licences again and run `e2e/c.spec.ts` |

**How a run works.** One compile worker loads the compiler and is kept. It compiles the program once
per run; each test then runs the result in a fresh worker with its own WASI shim: standard input,
output and exit only, **no files**, no command-line arguments, no network. It calls clang as
`clang`, not through the library's `compile()`, which compiles as C++. Flags: `-std=gnu17 -O0 -Wall
-fsanitize=undefined -fsanitize-trap=undefined`, an 8 MB stack and at most 256 MB of memory.
Warnings are shown with the output.

**Mistakes that stop a program.** WebAssembly alone lets a program write through a null pointer or
past an array and carry on. The trap checks stop those, division by zero and signed overflow. The
bare WebAssembly message is replaced by one that lists the likely causes; it cannot say which one,
or on which line.

**What is not caught:** overflowing a `malloc` block, use after free and uninitialised values. A
program that passes here can still be wrong on a desktop with sanitizers.

**Not tested:** phones, where the download and the compile speed matter most, and Safari and
Firefox.

## Java and C++ (not offered)

Write-code exercises in these languages can be saved, and stay out of sessions.

| Language | Recommendation | Why |
| --- | --- | --- |
| Java | **No-go for now** | The published teavm-javac files have no `Scanner` and no standard input, and ordinary library calls fail. One of ten exercises ran as written. |
| C++ | **Not now** | Works with the same toolchain as C, but has no exceptions and needs a further download to compile quickly. |

### How Java and C were measured (2026-12-21)

- [teavm-javac](https://github.com/konsoletyper/teavm-javac): the four files published on
  teavm.org, dated 2025-06-15. A newer build from source was **not** tried.
- [browsercc](https://github.com/BertalanD/browsercc) 0.1.1 from npm (checksum matched).
- Ten small programs per language (input, loops, functions, strings, records or structs,
  collections or sorting), compared with JDK 24 and Apple clang 21 on the same input.
- Headless Chrome 159 on an Apple silicon Mac, files served from the same machine, each tool in a worker
  under the same Content-Security-Policy as the Python worker. No request left the machine.

### Results

The C column was measured before C was enabled, on the same compiler.

| | Java (teavm-javac) | C (browsercc) |
| --- | --- | --- |
| Download: uncompressed / gzip / brotli | 6.7 / 4.1 / 3.9 MB | 94.5 / 29.7 / 24.0 MB |
| Ready, without network time | under 0.2 s | under 0.2 s |
| First compile | 0.5 s | 0.6 s |
| Later compiles | under 0.1 s | 0.2 to 0.4 s |
| Running a compiled exercise | about 10 ms | about 5 ms |
| Exercises matching the real toolchain | **1 of 10** | **10 of 10** |
| Compile errors | message with line number | clang's own message with line and column |
| Endless loop | stopped by ending the run worker; the compiler stays loaded | same |

Served with brotli, the first fetch at 10 Mbit/s takes about 3 s (Java) or 20 s (C). On
Vercel Hobby's 100 GB a month, C allows roughly 4,000 first loads. **Phones were not measured.**

### Java: what failed

- `java.util.Scanner` is not in the class library, `System.setIn` is missing, and reading
  `System.in` through `BufferedReader` fails when generating the program.
- Also missing or broken: `Throwable.getMessage()`, `System.exit`, `Integer::sum`, and
  `String.format("%.2f", x)`, which crashes.
- With stand-in `Scanner` and `InputStreamReader` classes added beside the program, seven of ten
  matched. Students would still meet the other gaps, with errors a real JDK would not give.
- Runtime errors read differently from Java's (`dereferencing a null pointer`, with no exception
  name or stack trace).

Revisit if teavm-javac publishes newer files, or if building it from source is worth trying. The
other Java option, [CheerpJ](https://cheerpj.com/docs/licensing), is a full JVM and free for
personal and educational use, but that tier must load from their servers.

### C++

Compiling a short `iostream` program took 1.7 s, or 0.5 s with the precompiled header (a further
8.9 MB brotli). `throw` fails at link time because the bundled library has no exception support.
Only these points were checked.

## Not covered here

- Exercises that use the runner (WP-C7, write code): see `docs/api.md`. The runner version stored with an exercise is `runner-1+pyodide-<version>`, or `runner-1+browsercc-<version>` for C (`runnerVersion()` in `src/lib/runner/exercise.ts`).
- A C or other exercise saved before its language could run has no reference check. It is left out of sessions until the owner opens and saves it in the editor; `npm run release:check` lists those.
