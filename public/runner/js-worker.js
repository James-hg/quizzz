// Runs one JavaScript program or function call for the in-browser code runner (WP-C6).
// Served with its own Content-Security-Policy (no network, no imports; see next.config.ts), and
// it also removes network APIs before any student code runs. It is a fresh worker per test, and
// the page stops it after the time limit. Results are practice evidence only ("self-checked").
"use strict";

const post = self.postMessage.bind(self);
// The real timers, kept before the program's own are counted.
const later = self.setTimeout.bind(self);
const repeat = self.setInterval.bind(self);
const cancel = self.clearTimeout.bind(self);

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

// How console.log shows values that are not text: close to what Node prints, with its default
// limits (80 columns, 2 levels of nesting, 100 items). src/lib/runner/js-worker.test.ts compares
// the two.
const BREAK_LENGTH = 80;
const MAX_DEPTH = 2;
const MAX_ITEMS = 100;

function show(value) {
  if (typeof value === "string") return value;
  try {
    return inspect(value, { seen: [], circular: new Map(), indent: 0, current: 0 }, 0);
  } catch {
    return String(value);
  }
}

function quote(text) {
  let mark = "'";
  if (text.includes("'")) {
    if (!text.includes('"')) mark = '"';
    else if (!text.includes("`") && !text.includes("${")) mark = "`";
  }
  const escapes = { "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r", "\\": "\\\\" };
  const body = text.replace(/[\u0000-\u001f\u007f\\'"`]/g, (c) => {
    if (c === mark) return `\\${c}`;
    if (c === "'" || c === '"' || c === "`") return c;
    return escapes[c] ?? `\\x${c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`;
  });
  return `${mark}${body}${mark}`;
}

function primitive(value) {
  if (typeof value === "string") return quote(value);
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : `${value}`;
  if (typeof value === "bigint") return `${value}n`;
  return String(value); // boolean, undefined, symbol, null
}

function functionName(fn) {
  const source = Function.prototype.toString.call(fn);
  if (/^class\b/.test(source)) {
    const parent = Object.getPrototypeOf(fn);
    const extending = parent && parent !== Function.prototype ? ` extends ${parent.name}` : "";
    return `[class ${fn.name || "(anonymous)"}${extending}]`;
  }
  const kind = Object.getPrototypeOf(fn)?.constructor?.name ?? "Function";
  return fn.name ? `[${kind}: ${fn.name}]` : `[${kind} (anonymous)]`;
}

function className(value) {
  for (let o = value; o; o = Object.getPrototypeOf(o)) {
    const ctor = Object.getOwnPropertyDescriptor(o, "constructor")?.value;
    if (typeof ctor === "function" && ctor.name) return ctor.name;
  }
  return null;
}

/** An object's own property as shown, without running any getter. */
function property(value, key, ctx, depth) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor.get) return descriptor.set ? "[Getter/Setter]" : "[Getter]";
  if (descriptor.set) return "[Setter]";
  return child(descriptor.value, ctx, depth);
}

function child(value, ctx, depth) {
  ctx.indent += 2;
  const text = inspect(value, ctx, depth + 1);
  ctx.indent -= 2;
  return text;
}

function labelled(value, key, ctx, depth) {
  const name =
    typeof key === "symbol"
      ? `[${String(key)}]`
      : /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(key)
        ? key
        : quote(key);
  return `${name}: ${property(value, key, ctx, depth)}`;
}

function extraKeys(value, skipIndexes) {
  const keys = Object.keys(value).filter((k) => !skipIndexes || !/^(0|[1-9]\d*)$/.test(k));
  const symbols = Object.getOwnPropertySymbols(value).filter((s) =>
    Object.prototype.propertyIsEnumerable.call(value, s),
  );
  return [...keys, ...symbols];
}

function more(count) {
  return `... ${count} more item${count === 1 ? "" : "s"}`;
}

function arrayItems(value, ctx, depth) {
  const output = [];
  let next = 0;
  const holes = (count) => output.push(`<${count} empty item${count === 1 ? "" : "s"}>`);
  for (const key of Object.keys(value)) {
    const index = Number(key);
    if (!/^(0|[1-9]\d*)$/.test(key) || index >= value.length) break;
    if (output.length >= MAX_ITEMS) break;
    if (index > next) {
      holes(index - next);
      next = index;
      if (output.length >= MAX_ITEMS) break;
    }
    output.push(property(value, key, ctx, depth));
    next++;
  }
  if (next < value.length) {
    if (output.length >= MAX_ITEMS) output.push(more(value.length - next));
    else holes(value.length - next);
  }
  return output;
}

function inspect(value, ctx, depth) {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return primitive(value);
  }
  if (ctx.seen.includes(value)) {
    if (!ctx.circular.has(value)) ctx.circular.set(value, ctx.circular.size + 1);
    return `[Circular *${ctx.circular.get(value)}]`;
  }

  const name = className(value);
  const prefix = name === null ? "[Object: null prototype] " : name === "Object" ? "" : `${name} `;
  let base = "";
  let open = `${prefix}{`;
  let close = "}";
  let isArray = false;
  let keys = null;
  let items = () => [];
  let size = 0;

  if (Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView))) {
    isArray = true;
    size = value.length;
    open = name === "Array" ? "[" : `${name}(${value.length}) [`;
    close = "]";
    keys = extraKeys(value, true);
    items = () => arrayItems(value, ctx, depth);
  } else if (value instanceof Map || value instanceof Set) {
    size = value.size;
    open = `${name}(${value.size}) {`;
    items = () => {
      const output = [];
      for (const entry of value) {
        if (output.length === MAX_ITEMS) {
          output.push(more(value.size - MAX_ITEMS));
          break;
        }
        output.push(
          value instanceof Map
            ? `${child(entry[0], ctx, depth)} => ${child(entry[1], ctx, depth)}`
            : child(entry, ctx, depth),
        );
      }
      return output;
    };
  } else if (typeof value === "function") {
    base = functionName(value);
  } else if (value instanceof Error) {
    const title = value.name === "Error" && name !== "Error" ? name : value.name;
    const text = value.message ? `${title}: ${value.message}` : `${title}`;
    base = depth === 0 ? text : `[${text}]`;
  } else if (value instanceof Date) {
    base = Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  } else if (value instanceof RegExp) {
    base = String(value);
  } else if (
    value instanceof Number ||
    value instanceof String ||
    value instanceof Boolean ||
    value instanceof Symbol
  ) {
    base = `[${name}: ${primitive(value.valueOf())}]`;
  } else if (value instanceof Promise) {
    return "Promise { <state not shown> }";
  } else if (value instanceof WeakMap || value instanceof WeakSet) {
    return `${name} { <items unknown> }`;
  }

  // A function, error or date is shown as itself, then any properties of its own.
  if (base) open = "{";
  keys ??= extraKeys(value, value instanceof String);
  if (size === 0 && keys.length === 0) {
    if (base) return base;
    return `${open}${close}`;
  }
  if (depth > MAX_DEPTH) return `[${name ?? "Object"}]`;

  ctx.seen.push(value);
  ctx.current = depth;
  const output = [...items(), ...keys.map((key) => labelled(value, key, ctx, depth))];
  ctx.seen.pop();
  if (ctx.circular.has(value)) {
    const reference = `<ref *${ctx.circular.get(value)}>`;
    base = base ? `${reference} ${base}` : reference;
  }

  return layout(output, base, open, close, ctx, depth, isArray ? value : null);
}

/** One line if it is short and not too deeply nested, otherwise one entry per line. */
function layout(entries, base, open, close, ctx, depth, array) {
  const output = array && entries.length > 6 ? columns(entries, ctx, array) : entries;
  const head = base ? `${base} ${open}` : open;
  if (ctx.current - depth < 3 && output.length === entries.length) {
    let length = output.length + ctx.indent + open.length + base.length + 10;
    for (const entry of output) length += entry.length;
    if (length <= BREAK_LENGTH && !base.includes("\n")) {
      const line = output.join(", ");
      if (!line.includes("\n")) return `${head} ${line} ${close}`;
    }
  }
  const gap = `\n${" ".repeat(ctx.indent)}`;
  return `${head}${gap}  ${output.join(`,${gap}  `)}${gap}${close}`;
}

/** A long list of short items in aligned columns, as Node groups them. */
function columns(output, ctx, array) {
  const count = output.length > MAX_ITEMS ? output.length - 1 : output.length;
  const widths = [];
  let longest = 0;
  let total = 0;
  for (let i = 0; i < count; i++) {
    widths.push(output[i].length);
    longest = Math.max(longest, output[i].length);
    total += output[i].length + 2;
  }
  const cell = longest + 2;
  if (cell * 3 + ctx.indent >= BREAK_LENGTH || (total / cell <= 5 && longest > 6)) return output;

  const bias = Math.sqrt(cell - total / output.length);
  const biased = Math.max(cell - 3 - bias, 1);
  const across = Math.min(
    Math.round(Math.sqrt(2.5 * biased * count) / biased),
    Math.floor((BREAK_LENGTH - ctx.indent) / cell),
    12,
    15,
  );
  if (across <= 1) return output;

  const columnWidths = [];
  for (let i = 0; i < across; i++) {
    let widest = 0;
    for (let j = i; j < output.length; j += across) widest = Math.max(widest, widths[j] ?? 0);
    columnWidths.push(widest + 2);
  }
  let numbers = true;
  for (let i = 0; i < output.length; i++) {
    if (typeof array[i] !== "number" && typeof array[i] !== "bigint") {
      numbers = false;
      break;
    }
  }
  const pad = (text, width) => (numbers ? text.padStart(width) : text.padEnd(width));
  const rows = [];
  for (let i = 0; i < count; i += across) {
    const end = Math.min(i + across, count);
    let row = "";
    let j = i;
    for (; j < end - 1; j++) row += pad(`${output[j]}, `, columnWidths[j - i]);
    row += numbers ? output[j].padStart(columnWidths[j - i] - 2) : output[j];
    rows.push(row);
  }
  if (count < output.length) rows.push(output[count]);
  return rows;
}

self.onmessage = async (event) => {
  const { code, test, maxOutput, timeMs } = event.data;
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

  let returnValue;
  let finished = false;
  const finish = (status) => {
    if (finished) return;
    finished = true;
    post({ type: "done", status, stdout, stderr, returnValue, truncated });
  };
  const fail = (error) => {
    if (finished) return;
    const message =
      error instanceof Error ? `${error.name}: ${error.message}` : `Error: ${show(error)}`;
    if (!truncated) stderr += `${message}\n`;
    else if (!stderr.endsWith("\n")) stderr += "\n";
    finish("error");
  };

  // The run lasts until every timer has fired or been cleared, as a program does under Node.
  const waiting = new Set();
  const counted =
    (schedule, once) =>
    (callback, ms, ...args) => {
      if (typeof callback !== "function") throw new TypeError("The callback must be a function.");
      const id = schedule(() => {
        if (once) waiting.delete(id);
        try {
          callback(...args);
        } catch (error) {
          fail(error);
        }
        // A program that catches the error from console.log would carry on until the time limit.
        if (truncated) finish("error");
      }, ms);
      waiting.add(id);
      return id;
    };
  self.setTimeout = counted(later, true);
  self.setInterval = counted(repeat, false);
  self.clearTimeout = self.clearInterval = (id) => {
    waiting.delete(id);
    cancel(id);
  };
  // Errors thrown once the program's first run through is over.
  self.addEventListener("error", (e) => {
    e.preventDefault();
    fail(e.error ?? e.message);
  });
  self.addEventListener("unhandledrejection", (e) => {
    e.preventDefault();
    fail(e.reason);
  });
  // Promises, then the browser's own report of a rejected one, both come before this resolves.
  const settled = () => new Promise((resolve) => later(() => later(resolve, 0), 0));
  // Answer just before the page gives up, so that what was printed is kept. A loop that never ends
  // does not let this run; the page then stops the worker.
  later(
    () => finish(returnValue === undefined ? "timeout" : "ok"),
    timeMs - Math.min(250, timeMs / 5),
  );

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
    do await settled();
    while (waiting.size > 0 && !finished);
    finish(truncated ? "error" : "ok");
  } catch (error) {
    fail(error);
  }
};

lockDown();
post({ type: "ready" });
