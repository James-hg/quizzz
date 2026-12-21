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

## Java, C and C++: research (WP-D6)

**Read on 2026-12-21. Nothing was downloaded or run**, so there are no startup times, compile times
or correctness results yet. Nothing is enabled; write-code exercises in these languages stay out of
sessions until the owner approves a language.

What a candidate has to do here: run in a worker with no network beyond this site, be served from
this site (the workers' CSP forbids other hosts), work without a paid service, and be legal to
redistribute.

### Candidates

| Candidate | For | Licence | Size (uncompressed) | What the pages say |
| --- | --- | --- | --- | --- |
| [teavm-javac](https://github.com/konsoletyper/teavm-javac) | Java | Apache-2.0; includes OpenJDK parts under GPLv2 with the Classpath Exception | about 6.7 MB (compiler 4.1, two class libraries 2.6; from HTTP headers) | javac in WebAssembly, compiles and runs offline. No releases listed; the hosted files are dated 2025-06-15. Standard input for the program is not described, and TeaVM offers only part of the Java library. |
| [CheerpJ](https://cheerpj.com/docs/licensing) | Java | Free "Community" licence for personal and educational use; business use needs a licence | not stated | A full JVM, but the free tier must load it from their CDN. Self-hosting is not part of that tier. |
| [browsercc](https://github.com/BertalanD/browsercc) | C, C++ | MIT for the project; licences of the bundled LLVM and libraries not checked | about 95 MB (clang 43, lld 23, sysroot 29), plus 19 MB optional precompiled C++ header | Compiles and runs with standard input. No C++ exceptions or threads. A small project (10 commits). |
| [@yowasp/clang](https://github.com/YoWASP/clang) | C, C++ | Apache-2.0 repository; npm says ISC | about 104 MB (npm) | The GitHub repository was archived on 2026-03-11, although npm shows a later change (2026-11-18). Check where it is maintained before relying on it. |
| [JSCPP](https://github.com/felixhao28/JSCPP) | C++ subset | MIT | about 21 MB (npm) | An interpreter, not a compiler; classes are experimental and much of the library is missing. npm unchanged since 2022. |
| [Wasmer SDK](https://github.com/wasmerio/wasmer-js) | C, C++ | not established | not stated | Alpha, and fetches packages from the Wasmer registry. |

### Recommendation

| Language | Recommendation | Why |
| --- | --- | --- |
| Java | **Measure teavm-javac first** | Small enough for a phone and can be self-hosted. Unknown: standard input, which library classes work, and what redistributing its GPL parts asks of us. |
| C | **Measure browsercc** | A real compiler that can be self-hosted. About 95 MB before compression is a heavy first load. |
| C++ | **Not now** | The same toolchain plus the large header, and no exceptions, which first-year courses may use. Revisit if C works well. |
| Rejected | CheerpJ, JSCPP, Wasmer SDK | Cannot be self-hosted for free; teaches behaviour that differs from real C++; alpha and needs their registry. |

### What measuring needs

1. The owner's OK to download teavm-javac (about 6.7 MB from teavm.org) and browsercc (about
   114 MB unpacked from npm).
2. Ten exercises per language. The sample courses have no write-code exercises yet, so these have to
   be written and checked against a real JDK and compiler.
3. For each: download size over the network, time to ready, compile and run time on a laptop and a
   phone, and results compared with the real toolchain (including compile errors, stdin, runtime
   errors and the time limit).

## Not covered here

- Exercises that use the runner (WP-C7, write code): see `docs/api.md`. The runner version stored with an exercise is `runner-1+pyodide-<version>` (`RUNNER_VERSION` in `src/lib/runner/exercise.ts`).
