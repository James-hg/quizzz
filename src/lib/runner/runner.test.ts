import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRunner, PYODIDE_VERSION } from "./runner";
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
