// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteCodeTest } from "@/lib/exercise-types/write-code";
import type { TestVerdict } from "@/lib/runner";
import { WriteCodeInput } from "./WriteCodeInput";

const runExercise = vi.fn();
vi.mock("@/lib/runner", () => ({
  runExercise: (...args: unknown[]) => runExercise(...args),
}));
afterEach(() => {
  cleanup();
  runExercise.mockReset();
});

const STARTER = "def add(a, b):\n    pass";
const TESTS: WriteCodeTest[] = [
  { id: "t1", name: "adds", kind: "call", functionName: "add", args: [1, 2], expected: 3 },
  { id: "t2", name: "prints", kind: "io", stdin: "Ada", expected: "Hi Ada" },
];

function verdict(test: WriteCodeTest, passed: boolean, got = ""): TestVerdict {
  return {
    test,
    passed,
    got,
    expected: String(test.expected),
    run: {
      testId: test.id,
      status: "ok",
      stdout: got,
      stderr: "",
      truncated: false,
      durationMs: 1,
    },
  };
}

function Harness({ runnable = true }: { runnable?: boolean }) {
  const [value, setValue] = useState<{
    code: string;
    results: { testId: string; passed: boolean }[] | null;
  }>({ code: STARTER, results: null });
  return (
    <>
      <WriteCodeInput
        language="python"
        starterCode={STARTER}
        tests={TESTS}
        runnable={runnable}
        value={value}
        disabled={false}
        onCode={(code) => setValue({ code, results: null })}
        onResults={(results) => setValue((v) => ({ ...v, results }))}
      />
      <output data-testid="value">{JSON.stringify(value)}</output>
    </>
  );
}
const current = () => JSON.parse(screen.getByTestId("value").textContent ?? "{}");

describe("WriteCodeInput", () => {
  it("shows every test, runs them from the keyboard, and reports what passed and failed", async () => {
    runExercise.mockImplementation(async (_l, _c, tests: WriteCodeTest[], opts) => {
      const all = [verdict(tests[0]!, true), verdict(tests[1]!, false, "Hi Bob")];
      all.forEach((v) => opts.onVerdict(v));
      return all;
    });
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole("list", { name: "Tests" }).children).toHaveLength(2);

    const box = screen.getByLabelText("Your Python code");
    await user.clear(box);
    await user.type(box, "def add(a, b):{Enter}    return a + b");
    const run = screen.getByRole("button", { name: "Run tests" });
    run.focus();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(current().results).toHaveLength(2));
    expect(current().results).toEqual([
      { testId: "t1", passed: true },
      { testId: "t2", passed: false },
    ]);
    expect(screen.getByText("1 of 2 tests passed")).toBeInTheDocument();
    expect(screen.getByText("Hi Bob")).toBeInTheDocument();
    expect(runExercise.mock.calls[0]![1]).toBe("def add(a, b):\n    return a + b");
  });

  it("forgets the results when the code is edited, and can go back to the starter code", async () => {
    runExercise.mockImplementation(async (_l, _c, tests: WriteCodeTest[]) =>
      tests.map((t) => verdict(t, true)),
    );
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByLabelText("Your Python code"), " ");
    await user.click(screen.getByRole("button", { name: "Run tests" }));
    await waitFor(() => expect(current().results).not.toBeNull());
    await user.type(screen.getByLabelText("Your Python code"), "x");
    expect(current().results).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to the starter code" }));
    expect(current().code).toBe(STARTER);
  });

  it("says plainly when the language cannot be run yet, and offers no Run", () => {
    render(<Harness runnable={false} />);
    expect(screen.getByText(/isn't available yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run tests" })).toBeDisabled();
  });
});
