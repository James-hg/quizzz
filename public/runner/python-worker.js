// Runs Python programs and function calls for the in-browser code runner (WP-C6), using Pyodide
// served from this site (public/runner/pyodide/<version>/). Served with its own
// Content-Security-Policy (see next.config.ts). Once the interpreter has loaded, network APIs are
// removed before any student code runs. The page stops the worker after the time limit.
// Results are practice evidence only ("self-checked").

const post = self.postMessage.bind(self);
let pyodide = null;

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

async function load(indexURL) {
  const { loadPyodide } = await import(/* turbopackIgnore: true */ `${indexURL}pyodide.mjs`);
  pyodide = await loadPyodide({ indexURL, stdout: () => {}, stderr: () => {} });
  lockDown();
}

function run({ code, test, maxOutput }) {
  let stdout = "";
  let stderr = "";
  let truncated = false;
  const write = (stream) => (text) => {
    if (truncated) return;
    const chunk = `${text}\n`;
    const room = maxOutput - stdout.length - stderr.length;
    if (chunk.length > room) {
      truncated = true;
      if (stream === "out") stdout += chunk.slice(0, Math.max(room, 0));
      else stderr += chunk.slice(0, Math.max(room, 0));
      throw new Error("Output limit reached.");
    }
    if (stream === "out") stdout += chunk;
    else stderr += chunk;
  };
  pyodide.setStdout({ batched: write("out") });
  pyodide.setStderr({ batched: write("err") });
  let given = false;
  pyodide.setStdin({
    stdin: () => {
      if (given) return null;
      given = true;
      return test.stdin ?? "";
    },
  });

  const globals = pyodide.globals.get("dict")();
  let status = "ok";
  let returnValue;
  try {
    pyodide.runPython(code, { globals, filename: "main.py" });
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
    status = "error";
    if (!truncated) {
      const text = error && error.message ? String(error.message) : String(error);
      stderr += text.endsWith("\n") ? text : `${text}\n`;
    }
  } finally {
    globals.destroy();
  }
  return { type: "done", status, stdout, stderr, returnValue, truncated };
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
