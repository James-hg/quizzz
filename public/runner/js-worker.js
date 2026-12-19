// Runs one JavaScript program or function call for the in-browser code runner (WP-C6).
// Served with its own Content-Security-Policy (no network, no imports; see next.config.ts), and
// it also removes network APIs before any student code runs. It is a fresh worker per test, and
// the page stops it after the time limit. Results are practice evidence only ("self-checked").
"use strict";

const post = self.postMessage.bind(self);

/** Network and storage APIs, replaced on the global and its prototypes so they cannot be restored. */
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

function show(value) {
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;
  if (typeof value === "bigint") return `${value}n`;
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

self.onmessage = async (event) => {
  const { code, test, maxOutput } = event.data;
  let stdout = "";
  let stderr = "";
  let truncated = false;
  const write = (stream, text) => {
    if (truncated) return;
    const used = stdout.length + stderr.length;
    const room = maxOutput - used;
    if (text.length > room) {
      text = text.slice(0, Math.max(room, 0));
      truncated = true;
    }
    if (stream === "out") stdout += text;
    else stderr += text;
    if (truncated) throw new Error("Output limit reached.");
  };
  const line =
    (stream) =>
    (...args) =>
      write(stream, `${args.map(show).join(" ")}\n`);
  const studentConsole = {
    log: line("out"),
    info: line("out"),
    debug: line("out"),
    warn: line("err"),
    error: line("err"),
  };
  const lines = (test.stdin ?? "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const queue = lines === "" ? [] : lines.split("\n");
  const input = () => (queue.length > 0 ? queue.shift() : null);

  let status = "ok";
  let returnValue;
  try {
    const name = test.kind === "call" ? test.functionName : null;
    if (name !== null && !/^[A-Za-z_$][\w$]*$/.test(name)) {
      throw new Error(`"${name}" is not a valid function name.`);
    }
    const body =
      name === null
        ? code
        : `${code}\n;return typeof ${name} === "function" ? ${name} : undefined;`;
    // Not strict mode: beginners' programs often assign to undeclared variables.
    const program = new Function("console", "input", "prompt", "readline", body);
    const result = program(studentConsole, input, input, input);
    if (name !== null) {
      if (typeof result !== "function") throw new Error(`No function named ${name} was defined.`);
      const value = await result(...(test.args ?? []));
      returnValue = value === undefined ? "undefined" : JSON.stringify(value);
      if (returnValue === undefined) returnValue = show(value);
    }
  } catch (error) {
    status = "error";
    const message =
      error instanceof Error ? `${error.name}: ${error.message}` : `Error: ${show(error)}`;
    if (!truncated) stderr += `${message}\n`;
    else if (!stderr.endsWith("\n")) stderr += "\n";
  }
  post({ type: "done", status, stdout, stderr, returnValue, truncated });
};

lockDown();
post({ type: "ready" });
