// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeEditor } from "./CodeEditor";

afterEach(cleanup);

function Harness({ initial = "", onRun }: { initial?: string; onRun?: () => void }) {
  const [code, setCode] = useState(initial);
  return (
    <>
      <label htmlFor="code">Code</label>
      <CodeEditor id="code" value={code} onChange={setCode} language="python" onRun={onRun} />
      <button type="button">After</button>
    </>
  );
}
const box = () => screen.getByLabelText<HTMLTextAreaElement>("Code");

describe("CodeEditor", () => {
  it("indents after a colon, goes back a level, and indents with Tab", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(box());
    await user.keyboard("if a:{Enter}b(){Enter}{Backspace}else:{Enter}c()");
    expect(box()).toHaveValue("if a:\n    b()\nelse:\n    c()");
    await user.keyboard("{Enter}{Tab}d");
    expect(box().value.endsWith("\n        d")).toBe(true);
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(box().value.endsWith("\n    d")).toBe(true);
  });

  it("can be left with the keyboard: Esc, then Tab, and says so", async () => {
    const user = userEvent.setup();
    render(<Harness initial="x" />);
    expect(box()).toHaveAccessibleDescription(/press Esc, then Tab/);
    await user.click(box());
    await user.keyboard("{Escape}{Tab}");
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
    // Esc counts only for the very next key.
    await user.click(box());
    await user.keyboard("{Escape}y{Tab}");
    expect(box()).toHaveFocus();
  });

  it("runs on Ctrl+Enter without adding a line, and comments with Ctrl+/", async () => {
    const onRun = vi.fn();
    const user = userEvent.setup();
    render(<Harness initial="x = 1" onRun={onRun} />);
    await user.click(box());
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(onRun).toHaveBeenCalledTimes(1);
    await user.keyboard("{Control>}/{/Control}");
    expect(box()).toHaveValue("# x = 1");
  });

  it("colours a hidden copy of the same text, with markup escaped", async () => {
    const { container } = render(<Harness initial={'if a:\r\n    print("<b>")'} />);
    await waitFor(() => expect(container.querySelector(".hljs-keyword")).not.toBeNull());
    const layer = container.querySelector(".code-editor-layer")!;
    expect(layer).toHaveAttribute("aria-hidden", "true");
    expect(layer.querySelector("b")).toBeNull();
    expect(layer.textContent).toBe(`${box().value}\n`);
    expect(container.querySelector(".code-editor-numbers")!.textContent).toBe("1\n2");
  });
});
