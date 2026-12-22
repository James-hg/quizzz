// Compiles one C program for the in-browser code runner. It holds clang and the linker, which are
// large, so the page keeps this worker and only reloads it after a problem. It never runs the
// student's program: c-run-worker.js does, in a worker of its own.
// Served with its own Content-Security-Policy (see next.config.ts).
"use strict";

const post = self.postMessage.bind(self);
let tools = null;

/** Trap checks stop the mistakes WebAssembly would otherwise let run (see docs/code-runner.md). */
const FLAGS = [
  "-std=gnu17",
  "-O0",
  "-Wall",
  "-fsanitize=undefined",
  "-fsanitize-trap=undefined",
  // 8 MB of stack as on a desktop, placed so that running out stops the program.
  "-Wl,-z,stack-size=8388608",
  "-Wl,--stack-first",
  "-Wl,--max-memory=268435456",
];

async function fetchBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  let bytes = await response.arrayBuffer();
  // Still compressed, unless the host already unpacked it on the way.
  const head = new Uint8Array(bytes, 0, 2);
  if (head[0] === 0x1f && head[1] === 0x8b) {
    const unpacked = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    bytes = await new Response(unpacked).arrayBuffer();
  }
  return bytes;
}

/** The files of a tar archive, as [path, contents]. */
function* untar(buffer) {
  const data = new Uint8Array(buffer);
  const text = new TextDecoder();
  const field = (at, length) => text.decode(data.subarray(at, at + length)).replace(/\0.*$/s, "");
  for (let at = 0; at + 512 <= data.length;) {
    const name = field(at, 100);
    if (!name) break;
    const size = parseInt(field(at + 124, 12).trim(), 8) || 0;
    const prefix = field(at + 345, 155);
    if (!name.endsWith("/")) {
      yield [prefix ? `${prefix}/${name}` : name, data.subarray(at + 512, at + 512 + size)];
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

async function load(baseURL) {
  const [{ default: Clang }, { default: LLD }, sysroot] = await Promise.all([
    import(`${baseURL}clang.js`),
    import(`${baseURL}lld.js`),
    fetchBytes(`${baseURL}sysroot.tar.gz`),
  ]);
  const files = [...untar(sysroot)];
  // Fetches both binaries now, so that "ready" means ready.
  const quiet = { print() {}, printErr() {} };
  await Clang({ thisProgram: "clang", ...quiet });
  await LLD({ thisProgram: "wasm-ld", ...quiet });
  tools = { Clang, LLD, files };
}

function addSysroot(module) {
  for (const [name, contents] of tools.files) {
    const dir = name.split("/").slice(0, -1).join("/");
    if (dir) module.FS.mkdirTree(dir);
    module.FS.writeFile(name, contents);
  }
}

/**
 * Clang's driver is asked what it would run (`-###`), and the compile and link steps are then run
 * directly: there are no processes here. Each step needs a fresh instance.
 */
async function compile(code) {
  const { Clang, LLD } = tools;
  let output = "";
  const options = { print() {}, printErr: (line) => (output += `${line}\n`) };

  const driver = await Clang({ thisProgram: "clang", ...options });
  driver.FS.writeFile("main.c", code);
  driver.FS.mkdirTree("/lib/wasm32-wasi");
  driver.FS.mkdirTree("/include/c++/v1");
  driver.FS.writeFile("/lib/wasm32-wasi/crt1-command.o", new Uint8Array(0));
  if (driver.callMain(["main.c", ...FLAGS, "-###"]) !== 0) {
    throw new Error(`the compiler could not start: ${output.trim().slice(-300)}`);
  }
  const lines = output.split("\n");
  output = "";
  const step = (marker) => {
    const line = lines.find((l) => l.includes(marker));
    if (!line) throw new Error(`the compiler gave no ${marker} step`);
    const args = line
      .match(/"(?:[^"\\]|\\.)*"/g)
      .map((quoted) => quoted.slice(1, -1).replace(/\\(.)/g, "$1"))
      .slice(1);
    return { args, result: args[args.indexOf("-o") + 1] };
  };
  const frontend = step("-cc1");
  const linker = step("wasm-ld");

  const clang = await Clang({ thisProgram: "clang", ...options });
  clang.FS.writeFile("main.c", code);
  addSysroot(clang);
  if (clang.callMain(frontend.args) !== 0) return { ok: false, output };
  const lld = await LLD({ thisProgram: "wasm-ld", ...options });
  addSysroot(lld);
  lld.FS.writeFile(frontend.result, clang.FS.readFile(frontend.result));
  if (lld.callMain(linker.args) !== 0) return { ok: false, output };
  return { ok: true, output, program: lld.FS.readFile(linker.result) };
}

self.onmessage = async (event) => {
  const message = event.data;
  try {
    if (message.type === "init") {
      await load(message.baseURL);
      post({ type: "ready" });
      return;
    }
    const result = await compile(message.code);
    post({ type: "compiled", ...result });
  } catch (error) {
    post({ type: "failed", error: String(error?.message ?? error) });
  }
};
