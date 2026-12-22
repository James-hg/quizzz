// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { BugFixInput } from "./BugFixInput";

afterEach(cleanup);

const CODE = "x = 1\nif x = 1:\n    print(x)";

function Harness({ askForLine = true }: { askForLine?: boolean }) {
  const [value, setValue] = useState({ selectedLines: [] as number[], code: CODE });
  return (
    <>
      <BugFixInput
        code={CODE}
        language="python"
        askForLine={askForLine}
        value={value}
        disabled={false}
        onPickLine={(n) =>
          setValue((v) => ({
            ...v,
            selectedLines: v.selectedLines.includes(n)
              ? v.selectedLines.filter((l) => l !== n)
              : [...v.selectedLines, n],
          }))
        }
        onCode={(code) => setValue((v) => ({ ...v, code }))}
        onReset={() => setValue((v) => ({ ...v, code: CODE }))}
      />
      <output data-testid="value">{JSON.stringify(value)}</output>
    </>
  );
}

const current = () => JSON.parse(screen.getByTestId("value").textContent ?? "{}");

describe("BugFixInput", () => {
  it("can pick the line and fix the code with the keyboard alone", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const line2 = screen.getByRole("button", { name: "Line 2: if x = 1:" });
    expect(line2).toHaveAttribute("aria-pressed", "false");
    line2.focus();
    await user.keyboard("{Enter}");
    expect(line2).toHaveAttribute("aria-pressed", "true");
    expect(current().selectedLines).toEqual([2]);

    // Tab reaches the code box; typing edits it; Tab is not trapped inside it.
    await user.tab();
    await user.tab();
    const box = screen.getByLabelText("Your fixed code");
    expect(box).toHaveFocus();
    await user.clear(box);
    await user.type(box, "x = 1{Enter}if x == 1:{Enter}print(x)");
    expect(current().code).toBe("x = 1\nif x == 1:\n    print(x)");
    // Tab indents here, so Esc comes first.
    await user.keyboard("{Escape}");
    await user.tab();
    expect(box).not.toHaveFocus();

    // The original can be restored.
    await user.click(screen.getByRole("button", { name: "Start again from the original code" }));
    expect(current().code).toBe(CODE);
  });

  it("goes straight to the fix when the question does not ask for the line", () => {
    render(<Harness askForLine={false} />);
    expect(screen.queryByRole("button", { name: /^Line 1/ })).toBeNull();
    expect(screen.getByLabelText("Your fixed code")).toHaveValue(CODE);
  });
});
