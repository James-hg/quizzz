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

## Not covered here

- Java, C and C++ (WP-D6: research, then the owner decides per language).
- Exercises that use the runner (WP-C7, write code): see `docs/api.md`. The runner version stored with an exercise is `runner-1+pyodide-<version>` (`RUNNER_VERSION` in `src/lib/runner/exercise.ts`).
