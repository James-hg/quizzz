import { describe, expect, it } from "vitest";
import type { WriteCodeTest } from "@/lib/exercise-types/write-code";
import { judge, toRunTest } from "./exercise";
import type { TestRun } from "./types";

const run = (over: Partial<TestRun> = {}): TestRun => ({
  testId: "t",
  status: "ok",
  stdout: "",
  stderr: "",
  truncated: false,
  durationMs: 1,
  ...over,
});

const io: WriteCodeTest = {
  id: "t",
  name: "echo",
  kind: "io",
  stdin: "Ada",
  expected: "Hello, Ada!",
};
const call: WriteCodeTest = {
  id: "t",
  name: "add",
  kind: "call",
  functionName: "add",
  args: [1, 2],
  expected: 3,
};

describe("judge", () => {
  it("passes an io test when the output matches, ignoring trailing spaces by default", () => {
    expect(judge(io, run({ stdout: "Hello, Ada!  \n" })).passed).toBe(true);
    expect(judge(io, run({ stdout: "Hello, Bob!\n" }))).toMatchObject({
      passed: false,
      got: "Hello, Bob!\n",
      expected: "Hello, Ada!",
    });
  });
  it("passes a call test when the return value matches", () => {
    expect(judge(call, run({ returnValue: "3" })).passed).toBe(true);
    expect(judge(call, run({ returnValue: "4" })).passed).toBe(false);
    expect(judge(call, run({})).passed).toBe(false);
  });
  it("never passes a run that errored, timed out or was stopped, whatever it printed", () => {
    for (const status of ["error", "timeout", "stopped", "unavailable"] as const) {
      expect(judge(io, run({ status, stdout: "Hello, Ada!" })).passed).toBe(false);
    }
  });
  it("turns an exercise test into what the runner needs", () => {
    expect(toRunTest(io)).toEqual({ id: "t", kind: "io", stdin: "Ada" });
    expect(toRunTest(call)).toEqual({ id: "t", kind: "call", functionName: "add", args: [1, 2] });
  });
});
