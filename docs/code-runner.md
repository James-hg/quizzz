# In-browser code runner

Students run Python and JavaScript in their own browser. **Nothing runs on the server**, and a
browser-run result is practice evidence only ("self-checked"): it never feeds scored evidence, exam
mode or the review scheduler. Java, C and C++ are not runnable yet (WP-D6 decides, per language).

## How it works

- `src/lib/runner/` is the client-only module: `browserRunner().run({ language, code, tests, limits, signal })`
  returns one result per test (`status`, `stdout`, `stderr`, `returnValue`, `truncated`, `durationMs`).
- A test is either `io` (run the whole program with some `stdin`) or `call` (run the program, then call a
  function with JSON arguments and read its return value as JSON).
- **Python** (`public/runner/python-worker.js`): one worker that loads Pyodide once; each test gets fresh
  globals. `input()` reads the test's stdin.
- **JavaScript** (`public/runner/js-worker.js`): a new worker per test. `input()` / `prompt()` /
  `readline()` read the test's stdin, one line per call. `console.log` is captured.
- Compare results with `outputMatches` (`exact`, `trimmed`, `float`) and `returnMatches`.
- The **Try code** page (`/try`) is a scratchpad that uses the same runner.

## Limits and safety

| Limit | Value | Where |
|---|---|---|
| Time per test | 5 s (default), then the worker is terminated | `exchange()` in `runner.ts` |
| Output per test | 20 000 characters, then the run stops with "Output limit reached" | the workers |
| Stop button | aborts the run and terminates the worker | `AbortSignal` |
| First load | 60 s to load Python before it gives up | `LOAD_TIMEOUT_MS` |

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

## Java, C and C++ (WP-D6)

**Measured on 2026-12-21. Nothing is enabled:** write-code exercises in these languages stay out of
sessions until the owner approves a language.

### Recommendation

| Language | Recommendation | Why |
| --- | --- | --- |
| C | **Go** | All ten exercises matched a real compiler and compiles took well under a second. The cost is a large first download. |
| Java | **No-go for now** | The published teavm-javac files have no `Scanner` and no standard input, and ordinary library calls fail. One of ten exercises ran as written. |
| C++ | **Not now** | Works with the same toolchain, but has no exceptions and needs a further download to compile quickly. |

The owner decides each language.

### How it was measured

- [teavm-javac](https://github.com/konsoletyper/teavm-javac): the four files published on
  teavm.org, dated 2025-06-15. A newer build from source was **not** tried.
- [browsercc](https://github.com/BertalanD/browsercc) 0.1.1 from npm (checksum matched).
- Ten small programs per language (input, loops, functions, strings, records or structs,
  collections or sorting), compared with JDK 24 and Apple clang 21 on the same input.
- Headless Chrome 159 on an Apple silicon Mac, files served from the same machine, each tool in a worker
  under the same Content-Security-Policy as the Python worker. No request left the machine.

### Results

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

### C: what enabling it needs

- **Drive clang directly.** The library's `compile()` runs it as `clang++`, which rejects
  `-std=c17` and would compile C by C++ rules. Calling `Clang` and `LLD` with `thisProgram: "clang"`
  works.
- **Turn on trap checks** (`-O0 -fsanitize=undefined -fsanitize-trap=undefined`). WebAssembly does
  not stop a program that writes through a null pointer or past an array: at `-O0` without the
  checks, both
  ran to the end and printed output. With them, those two and division by zero stop the run, and
  the ten exercises still matched. The message is only `unreachable`, so the app has to explain it.
- Heap overflows and use after free were not tested, and these checks are not meant to catch them.
  A passing run is weaker evidence than on a desktop with sanitizers.
- **Licences:** the package ships only its own MIT licence. Find and ship the licences of the
  bundled LLVM, wasi-libc and libc++ before redistributing it.
- A small project (10 commits). Pin the version and keep the files self-hosted.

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

- Exercises that use the runner (WP-C7, write code): see `docs/api.md`. The runner version stored with an exercise is `runner-1+pyodide-<version>` (`RUNNER_VERSION` in `src/lib/runner/exercise.ts`).
