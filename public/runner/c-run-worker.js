// Runs one compiled C program (WebAssembly) for one test, for the in-browser code runner.
// The program can only call what is given to it here: standard input and output, and exit. There
// is no file system and no network. It is a fresh worker per test, and the page stops it after the
// time limit. Served with its own Content-Security-Policy (see next.config.ts).
"use strict";

const post = self.postMessage.bind(self);

/** WASI error numbers. */
const BAD_DESCRIPTOR = 8;
const NOT_SUPPORTED = 52;

class Exit {
  constructor(code) {
    this.code = code;
  }
}
class OutputLimit {}

/** What a stopped program is told, in place of the bare WebAssembly message. */
function explain(message, stderr) {
  if (/unreachable/i.test(message)) {
    // A failed assert has already said what happened.
    if (stderr.includes("Assertion failed")) return "";
    return "The program was stopped because it did something C does not allow: for example dividing by zero, using a null pointer, going past the end of an array, overflowing a signed integer, or calling abort().";
  }
  if (/out of bounds/i.test(message) && /memory/i.test(message)) {
    return "The program was stopped because it used memory it does not own: a bad pointer, or a very large or endless recursion.";
  }
  if (/call stack|recursion/i.test(message)) {
    return "The functions called each other too deeply. Is there a recursion that never stops?";
  }
  if (/divide by zero|division by zero/i.test(message)) return "Division by zero.";
  if (/signature mismatch|null function|table/i.test(message)) {
    return "The program called a function through a bad function pointer.";
  }
  return `The program stopped: ${message}`;
}

async function run({ program, test, maxOutput }) {
  const input = new TextEncoder().encode(test.stdin ?? "");
  let inputAt = 0;
  let memory = null;
  let used = 0;
  let truncated = false;
  const streams = { 1: [], 2: [] };
  const view = () => new DataView(memory.buffer);
  const vectors = (at, count) =>
    Array.from({ length: count }, (_, i) => [
      view().getUint32(at + 8 * i, true),
      view().getUint32(at + 8 * i + 4, true),
    ]);
  const none = (countAt, sizeAt) => {
    view().setUint32(countAt, 0, true);
    view().setUint32(sizeAt, 0, true);
    return 0;
  };
  const calls = {
    args_sizes_get: none,
    args_get: () => 0,
    environ_sizes_get: none,
    environ_get: () => 0,
    fd_write(fd, iov, count, writtenAt) {
      if (fd !== 1 && fd !== 2) return BAD_DESCRIPTOR;
      let total = 0;
      for (const [start, length] of vectors(iov, count)) {
        const room = maxOutput - used;
        const chunk = new Uint8Array(memory.buffer, start, Math.min(length, room)).slice();
        streams[fd].push(chunk);
        used += chunk.length;
        total += length;
        if (length > room) {
          truncated = true;
          throw new OutputLimit();
        }
      }
      view().setUint32(writtenAt, total, true);
      return 0;
    },
    fd_read(fd, iov, count, readAt) {
      if (fd !== 0) return BAD_DESCRIPTOR;
      let total = 0;
      for (const [start, length] of vectors(iov, count)) {
        const chunk = input.subarray(inputAt, inputAt + length);
        new Uint8Array(memory.buffer, start, chunk.length).set(chunk);
        inputAt += chunk.length;
        total += chunk.length;
        if (chunk.length < length) break;
      }
      view().setUint32(readAt, total, true);
      return 0;
    },
    // Says the standard streams are a terminal, so printed lines appear even if the program stops.
    fd_fdstat_get(fd, at) {
      if (fd > 2) return BAD_DESCRIPTOR;
      new Uint8Array(memory.buffer, at, 24).fill(0);
      view().setUint8(at, 2);
      return 0;
    },
    fd_prestat_get: () => BAD_DESCRIPTOR,
    fd_close: () => 0,
    clock_time_get(_clock, _precision, at) {
      view().setBigUint64(at, BigInt(Math.round(performance.now() * 1e6)), true);
      return 0;
    },
    random_get(at, length) {
      crypto.getRandomValues(new Uint8Array(memory.buffer, at, Math.min(length, 65536)));
      return 0;
    },
    proc_exit(code) {
      throw new Exit(code);
    },
  };
  const wasi = new Proxy(calls, {
    get: (target, name) => (Object.hasOwn(target, name) ? target[name] : () => NOT_SUPPORTED),
  });

  const text = (chunks) => {
    const decoder = new TextDecoder();
    return chunks.map((c) => decoder.decode(c, { stream: true })).join("") + decoder.decode();
  };
  let exit = 0;
  let trap = null;
  try {
    const compiled = await WebAssembly.compile(program);
    const instance = await WebAssembly.instantiate(compiled, { wasi_snapshot_preview1: wasi });
    memory = instance.exports.memory;
    instance.exports._start();
  } catch (error) {
    if (error instanceof Exit) exit = error.code;
    else if (!(error instanceof OutputLimit)) trap = String(error?.message ?? error);
  }
  const stdout = text(streams[1]);
  let stderr = text(streams[2]);
  const note = (line) => {
    if (!line) return;
    if (stderr && !stderr.endsWith("\n")) stderr += "\n";
    stderr += `${line}\n`;
  };
  if (truncated) note("Output limit reached.");
  else if (trap !== null) note(explain(trap, stderr));
  else if (exit !== 0) note(`The program ended with exit code ${exit}.`);
  const status = truncated || trap !== null || exit !== 0 ? "error" : "ok";
  return { type: "done", status, stdout, stderr, truncated };
}

self.onmessage = async (event) => post(await run(event.data));

post({ type: "ready" });
