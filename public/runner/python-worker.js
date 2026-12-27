// Runs Python programs and function calls for the in-browser code runner (WP-C6), using Pyodide
// served from this site (public/runner/pyodide/<version>/). Served with its own
// Content-Security-Policy (see next.config.ts). Once the interpreter has loaded, network APIs are
// removed before any student code runs. The page stops the worker after the time limit.
// Results are practice evidence only ("self-checked").

const post = self.postMessage.bind(self);
let pyodide = null;
let streams = null;
let exited = null;
let modules = null;

function lockDown() {
  const blocked = function blocked() {
    throw new Error("Network access is not available when running code here.");
  };
  const names = [
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "WebTransport",
    "EventSource",
    "importScripts",
    "Worker",
    "SharedWorker",
    "BroadcastChannel",
    "RTCPeerConnection",
    "indexedDB",
    "caches",
  ];
  const targets = [];
  for (let o = self; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) targets.push(o);
  for (const target of targets) {
    for (const name of names) {
      try {
        Object.defineProperty(target, name, {
          value: blocked,
          writable: false,
          configurable: false,
        });
      } catch {
        // Not definable on this object; another target in the chain covers it.
      }
    }
  }
}

// The call harness: arguments arrive as JSON, the return value leaves as JSON.
const CALL = `
import json as __json
__result = __fn(*__json.loads(__args))
try:
    __out = __json.dumps(__result)
except (TypeError, ValueError):
    __out = repr(__result)
__out
`;

// Text waits in Python's stream buffers, and this interpreter is used again. So each run gets new
// streams: output is emptied while the run that wrote it is still on, and unread input is dropped.
const STREAMS = `
import gc, io, sys

mine = []

def fresh():
    def file(fd):
        return io.FileIO(fd, "w", closefd=False)

    sys.stdin = sys.__stdin__ = io.TextIOWrapper(
        io.BufferedReader(io.FileIO(0, closefd=False)), encoding="utf-8"
    )
    sys.stdout = sys.__stdout__ = io.TextIOWrapper(
        io.BufferedWriter(file(1)), encoding="utf-8", line_buffering=True
    )
    # Not buffered: a traceback is formatted by writing to stderr, and would take along what the
    # program had written there without a newline.
    sys.stderr = sys.__stderr__ = io.TextIOWrapper(
        file(2), encoding="utf-8", errors="backslashreplace", write_through=True
    )
    mine[:] = [sys.stdout, sys.stderr]

def flush():
    # The last traceback keeps the program's objects alive, and belongs to this run only.
    sys.last_exc = sys.last_value = sys.last_traceback = None
    # Finalisers of the program's objects may still print.
    gc.collect()
    # The program may have replaced sys.stdout, for example with a wrapper of its own.
    for stream in [sys.stdout, sys.stderr, *mine]:
        # A second try empties the buffer when the first one hits the output limit.
        for _ in range(2):
            try:
                stream.flush()
                break
            except BaseException:
                pass
`;

// exit(), quit() and sys.exit() raise SystemExit. That ends the program; it is not a crash.
const EXIT = `
import json, sys

def exited():
    error = getattr(sys, "last_exc", None)
    if not isinstance(error, SystemExit):
        return None
    code = error.code
    if code is None or (isinstance(code, int) and code == 0):
        return json.dumps({"failed": False, "message": ""})
    if isinstance(code, int):
        code = f"The program ended with exit code {int(code)}."
    return json.dumps({"failed": True, "message": str(code)})
`;

// Each run gets a module of its own, in sys.modules while it runs: dataclasses, type hints and
// pickle look a class's module up there. Run as a program it is `__main__`, as with `python
// main.py`. Loaded to test one function it is `main`, so that guarded code stays out.
const MODULE = `
import sys
from types import ModuleType

saved = {}

def enter(name):
    program = ModuleType(name)
    # A new __main__ either way, so that what one run puts there does not reach the next.
    new = {"__main__": ModuleType("__main__"), name: program}
    saved.update((key, sys.modules.get(key)) for key in new)
    sys.modules.update(new)
    return program.__dict__

def leave():
    for key, earlier in saved.items():
        if earlier is None:
            sys.modules.pop(key, None)
        else:
            sys.modules[key] = earlier
    saved.clear()
`;

async function load(indexURL) {
  const { loadPyodide } = await import(/* turbopackIgnore: true */ `${indexURL}pyodide.mjs`);
  pyodide = await loadPyodide({ indexURL, stdout: () => {}, stderr: () => {} });
  const namespace = pyodide.globals.get("dict")();
  pyodide.runPython(STREAMS, { globals: namespace });
  pyodide.runPython(EXIT, { globals: namespace });
  pyodide.runPython(MODULE, { globals: namespace });
  streams = { fresh: namespace.get("fresh"), flush: namespace.get("flush") };
  exited = namespace.get("exited");
  modules = { enter: namespace.get("enter"), leave: namespace.get("leave") };
  lockDown();
}

/** How a run that raised ended: a call to exit, or an error with its traceback. */
function ending(error, test) {
  let exit;
  try {
    exit = exited();
  } catch {
    // An exit value that cannot be shown as text: show the traceback instead.
  }
  if (!exit) {
    const text = error && error.message ? String(error.message) : String(error);
    return { status: "error", failure: text.endsWith("\n") ? text : `${text}\n` };
  }
  const { failed, message } = JSON.parse(exit);
  const said = message ? `${message}\n` : "";
  if (test.kind === "call") {
    const why = `The program ended before ${test.functionName}() returned, so there is no value to check.\n`;
    return { status: "error", failure: said + why };
  }
  return { status: failed ? "error" : "ok", failure: said || undefined };
}

function run({ code, test, maxOutput }) {
  const output = { out: "", err: "" };
  let truncated = false;
  const add = (stream, text) => {
    if (truncated) return;
    const room = maxOutput - output.out.length - output.err.length;
    if (text.length > room) {
      truncated = true;
      output[stream] += text.slice(0, Math.max(room, 0));
      throw new Error("Output limit reached.");
    }
    output[stream] += text;
  };
  // The bytes exactly as Python writes them. A character can be split between two writes.
  const decoders = { out: new TextDecoder(), err: new TextDecoder() };
  const writer = (stream) => ({
    write: (bytes) => {
      add(stream, decoders[stream].decode(bytes, { stream: true }));
      return bytes.length;
    },
  });
  pyodide.setStdout(writer("out"));
  pyodide.setStderr(writer("err"));
  streams.fresh();
  let given = false;
  pyodide.setStdin({
    stdin: () => {
      if (given) return null;
      given = true;
      return test.stdin ?? "";
    },
  });

  const globals = modules.enter(test.kind === "call" ? "main" : "__main__");
  let status = "ok";
  let returnValue;
  let failure;
  try {
    const last = pyodide.runPython(code, { globals, filename: "main.py" });
    // A value on the last line is not used, and holding on to it would keep its objects alive.
    last?.destroy?.();
    if (test.kind === "call") {
      const fn = globals.get(test.functionName);
      if (!fn || typeof fn !== "function") {
        throw new Error(`No function named ${test.functionName} was defined.`);
      }
      globals.set("__fn", fn);
      globals.set("__args", JSON.stringify(test.args ?? []));
      returnValue = pyodide.runPython(CALL, { globals });
      fn.destroy?.();
    }
  } catch (error) {
    if (truncated) status = "error";
    else ({ status, failure } = ending(error, test));
  } finally {
    // Before the flush, which collects what the program leaves behind.
    globals.destroy();
    modules.leave();
  }
  streams.flush();
  // What was still waiting in the buffers can be the part that goes over the limit.
  if (truncated) status = "error";
  return {
    type: "done",
    status,
    stdout: output.out,
    stderr: output.err,
    error: failure,
    returnValue,
    truncated,
  };
}

self.onmessage = async (event) => {
  const message = event.data;
  if (message.type === "init") {
    try {
      await load(message.indexURL);
      post({ type: "ready" });
    } catch (error) {
      post({ type: "failed", error: String(error && error.message ? error.message : error) });
    }
    return;
  }
  if (message.type === "run") post(run(message));
};
