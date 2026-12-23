import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLANG_VERSION, createRunner, PYODIDE_VERSION } from "./runner";
import type { WorkerLike, WorkerReply } from "./types";

/** A worker that answers from a script, or never answers (a loop that does not end). */
class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  terminated = false;
  sent: unknown[] = [];
  constructor(
    private respond: (msg: unknown) => WorkerReply | null,
    private readyAtStart = false,
  ) {
    if (readyAtStart) queueMicrotask(() => this.reply({ type: "ready" }));
  }
  reply(data: WorkerReply) {
    this.onmessage?.({ data } as MessageEvent<WorkerReply>);
  }
  postMessage(msg: unknown) {
    this.sent.push(msg);
    const answer = this.respond(msg);
    if (answer) queueMicrotask(() => this.reply(answer));
  }
  terminate() {
    this.terminated = true;
  }
}

const done = (stdout: string): WorkerReply => ({
  type: "done",
  status: "ok",
  stdout,
  stderr: "",
  truncated: false,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("runner", () => {
  it("keeps the installed Pyodide version in step with the path it loads from", () => {
    const pkg = JSON.parse(readFileSync("node_modules/pyodide/package.json", "utf8"));
    expect(PYODIDE_VERSION).toBe(pkg.version);
  });

  it("keeps the installed C compiler version in step with the path it loads from", () => {
    const pkg = JSON.parse(readFileSync("node_modules/browsercc/package.json", "utf8"));
    expect(CLANG_VERSION).toBe(pkg.version);
  });

  it("reports languages it cannot run as unavailable, without starting a worker", async () => {
    const makeWorker = vi.fn();
    const results = await createRunner({ makeWorker }).run({
      language: "java",
      code: "class A {}",
      tests: [{ id: "t1", kind: "io" }],
    });
    expect(results[0]).toMatchObject({ testId: "t1", status: "unavailable" });
    expect(makeWorker).not.toHaveBeenCalled();
  });

  it("loads Python once and reuses the worker for every test", async () => {
    const workers: FakeWorker[] = [];
    const runner = createRunner({
      makeWorker: () => {
        const w = new FakeWorker((m) =>
          (m as { type: string }).type === "init" ? { type: "ready" } : done("hi\n"),
        );
        workers.push(w);
        return w;
      },
    });
    const statuses: string[] = [];
    const first = await runner.run({
      language: "python",
      code: "print('hi')",
      tests: [
        { id: "a", kind: "io" },
        { id: "b", kind: "io" },
      ],
      onStatus: (s) => statuses.push(s),
    });
    expect(first.map((r) => [r.testId, r.status, r.stdout])).toEqual([
      ["a", "ok", "hi\n"],
      ["b", "ok", "hi\n"],
    ]);
    await runner.run({ language: "python", code: "", tests: [{ id: "c", kind: "io" }] });
    expect(workers).toHaveLength(1);
    expect(statuses[0]).toBe("loading");
  });

  it("keeps what a program wrote to stderr ahead of the traceback that stopped it", async () => {
    const traceback = [
      "Traceback (most recent call last):",
      '  File "/lib/python314.zip/_pyodide/_base.py", line 1, in eval_code',
      '  File "main.py", line 2, in <module>',
      "ValueError: boom",
      "",
    ].join("\n");
    const runner = createRunner({
      makeWorker: () =>
        new FakeWorker((m) =>
          (m as { type: string }).type === "init"
            ? { type: "ready" }
            : {
                type: "done",
                status: "error",
                stdout: "",
                stderr: "note",
                error: traceback,
                truncated: false,
              },
        ),
    });
    const [result] = await runner.run({
      language: "python",
      code: "",
      tests: [{ id: "a", kind: "io" }],
    });
    expect(result!.stderr).toBe(
      'note\nTraceback (most recent call last):\n  File "main.py", line 2, in <module>\nValueError: boom\n',
    );
  });

  it("tells the worker the time limit, and keeps what it printed when it stops there", async () => {
    const worker = new FakeWorker(
      () => ({
        type: "done",
        status: "timeout",
        stdout: "tick\n",
        stderr: "",
        truncated: false,
      }),
      true,
    );
    const runner = createRunner({ makeWorker: () => worker });
    const [result] = await runner.run({
      language: "javascript",
      code: "setInterval(() => console.log('tick'), 1)",
      tests: [{ id: "a", kind: "io" }],
      limits: { timeMs: 2000 },
    });
    expect(worker.sent).toMatchObject([{ type: "run", timeMs: 2000 }]);
    expect(result).toMatchObject({ status: "timeout", stdout: "tick\n" });
    expect(result!.stderr).toContain("Stopped after 2 s");
  });

  it("stops a test that runs past the time limit and loads Python afresh next time", async () => {
    const workers: FakeWorker[] = [];
    const runner = createRunner({
      makeWorker: () => {
        const first = workers.length === 0;
        const w = new FakeWorker((m) => {
          if ((m as { type: string }).type === "init") return { type: "ready" };
          return first ? null : done("ok\n"); // the first worker never answers a run
        });
        workers.push(w);
        return w;
      },
    });
    const pending = runner.run({
      language: "python",
      code: "while True: pass",
      tests: [{ id: "loop", kind: "io" }],
      limits: { timeMs: 1000 },
    });
    await vi.advanceTimersByTimeAsync(1100);
    const [result] = await pending;
    expect(result).toMatchObject({ status: "timeout" });
    expect(result!.stderr).toContain("Stopped after 1 s");
    expect(workers[0]!.terminated).toBe(true);

    const [next] = await runner.run({
      language: "python",
      code: "",
      tests: [{ id: "x", kind: "io" }],
    });
    expect(next).toMatchObject({ status: "ok", stdout: "ok\n" });
    expect(workers).toHaveLength(2);
  });

  it("gives JavaScript a fresh worker per test and stops each when done", async () => {
    const workers: FakeWorker[] = [];
    const runner = createRunner({
      makeWorker: () => {
        const w = new FakeWorker(() => done("1\n"), true);
        workers.push(w);
        return w;
      },
    });
    const results = await runner.run({
      language: "javascript",
      code: "console.log(1)",
      tests: [
        { id: "a", kind: "io" },
        { id: "b", kind: "io" },
      ],
    });
    expect(results.map((r) => r.status)).toEqual(["ok", "ok"]);
    expect(workers).toHaveLength(2);
    expect(workers.every((w) => w.terminated)).toBe(true);
  });

  it("stops at once when asked to (the Stop button)", async () => {
    const controller = new AbortController();
    const runner = createRunner({
      makeWorker: () => new FakeWorker(() => null, true),
    });
    const pending = runner.run({
      language: "javascript",
      code: "x",
      tests: [
        { id: "a", kind: "io" },
        { id: "b", kind: "io" },
      ],
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    const results = await pending;
    expect(results.map((r) => r.status)).toEqual(["stopped", "stopped"]);
  });

  it("reports a worker that fails to start", async () => {
    const runner = createRunner({
      makeWorker: () =>
        new FakeWorker((m) =>
          (m as { type: string }).type === "init" ? { type: "failed", error: "no wasm" } : null,
        ),
    });
    const [result] = await runner.run({
      language: "python",
      code: "",
      tests: [{ id: "a", kind: "io" }],
    });
    expect(result).toMatchObject({ status: "unavailable" });
    expect(result!.stderr).toContain("no wasm");
  });
});

describe("runner: C", () => {
  const io = (id: string) => ({ id, kind: "io" as const });
  const compiled: WorkerReply = {
    type: "compiled",
    ok: true,
    output: "",
    program: new Uint8Array([0]),
  };

  /** A compiler that answers `compile` with `result`, and programs that answer with `program`. */
  function setup(result: WorkerReply | null, program: () => WorkerReply | null = () => done("1")) {
    const made: { kind: string; worker: FakeWorker }[] = [];
    const runner = createRunner({
      makeWorker: (kind) => {
        const worker =
          kind === "c-compile"
            ? new FakeWorker((msg) =>
                (msg as { type: string }).type === "init" ? { type: "ready" } : result,
              )
            : new FakeWorker(program, true);
        made.push({ kind, worker });
        return worker;
      },
    });
    return { runner, made };
  }

  it("compiles once, runs each test in a fresh worker and keeps the compiler", async () => {
    const { runner, made } = setup(compiled);
    const first = await runner.run({ language: "c", code: "x", tests: [io("a"), io("b")] });
    await runner.run({ language: "c", code: "x", tests: [io("a")] });
    expect(first.map((r) => [r.status, r.stdout])).toEqual([
      ["ok", "1"],
      ["ok", "1"],
    ]);
    expect(made.map((m) => m.kind)).toEqual(["c-compile", "c-run", "c-run", "c-run"]);
    expect(made[0]!.worker.terminated).toBe(false);
    expect(made.slice(1).every((m) => m.worker.terminated)).toBe(true);
  });

  it("gives every test the compiler's message when the program does not compile", async () => {
    const { runner, made } = setup({
      type: "compiled",
      ok: false,
      output: "main.c:1:1: error: expected ';'\n",
    });
    const results = await runner.run({ language: "c", code: "x", tests: [io("a"), io("b")] });
    expect(results.map((r) => r.status)).toEqual(["error", "error"]);
    expect(results[1]!.stderr).toContain("expected ';'");
    expect(made).toHaveLength(1);
  });

  it("puts the compiler's warnings before what the program wrote", async () => {
    const { runner } = setup({ ...compiled, output: "main.c:2: warning: unused\n" });
    const [result] = await runner.run({ language: "c", code: "x", tests: [io("a")] });
    expect(result).toMatchObject({ status: "ok", stderr: "main.c:2: warning: unused\n" });
  });

  it("stops a program that runs past the time limit, without dropping the compiler", async () => {
    const { runner, made } = setup(compiled, () => null);
    const running = runner.run({ language: "c", code: "x", tests: [io("a")] });
    await vi.advanceTimersByTimeAsync(5_000);
    const [result] = await running;
    expect(result!.status).toBe("timeout");
    expect(made[0]!.worker.terminated).toBe(false);
    expect(made[1]!.worker.terminated).toBe(true);
  });

  it("loads the compiler again after it stops answering", async () => {
    const { runner, made } = setup(null);
    const running = runner.run({ language: "c", code: "x", tests: [io("a")] });
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await running)[0]!.status).toBe("timeout");
    expect(made[0]!.worker.terminated).toBe(true);
  });

  it("tells the app when the compiler cannot load, but not when the student stops it", async () => {
    const onLoadFailure = vi.fn();
    const failing = createRunner({
      makeWorker: () => new FakeWorker(() => ({ type: "failed", error: "no memory" })),
      onLoadFailure,
    });
    await failing.run({ language: "c", code: "x", tests: [io("a")] });
    expect(onLoadFailure).toHaveBeenCalledWith("The C compiler could not start: no memory");

    onLoadFailure.mockClear();
    const stop = new AbortController();
    const slow = createRunner({ makeWorker: () => new FakeWorker(() => null), onLoadFailure });
    const run = slow.run({ language: "c", code: "x", tests: [io("a")], signal: stop.signal });
    stop.abort();
    expect((await run)[0]!.status).toBe("stopped");
    expect(onLoadFailure).not.toHaveBeenCalled();
  });

  it("does not offer to call a C function", async () => {
    const { runner } = setup(compiled);
    const [result] = await runner.run({
      language: "c",
      code: "x",
      tests: [{ id: "a", kind: "call", functionName: "f", args: [] }],
    });
    expect(result!.status).toBe("error");
  });
});
