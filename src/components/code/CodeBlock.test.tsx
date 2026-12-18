// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CodeBlock, CodeLanguageProvider } from "./CodeBlock";

afterEach(cleanup);

describe("CodeBlock", () => {
  it("shows the code as text, labelled with its language, then highlights it", async () => {
    const { container } = render(<CodeBlock code={"def f():\n    return 1"} language="python" />);
    const block = screen.getByLabelText("Python code");
    expect(block).toHaveTextContent("def f():");
    expect(block).toHaveAttribute("tabindex", "0");
    await waitFor(() => expect(container.querySelector(".hljs-keyword")).not.toBeNull());
    expect(block).toHaveTextContent("return 1");
  });

  it("stays plain without a language", async () => {
    const { container } = render(<CodeBlock code="x = 1" />);
    expect(screen.getByLabelText("Code")).toHaveTextContent("x = 1");
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector(".hljs-keyword")).toBeNull();
  });

  it("takes the language from a provider", async () => {
    const { container } = render(
      <CodeLanguageProvider language="java">
        <CodeBlock code="public class A {}" />
      </CodeLanguageProvider>,
    );
    expect(screen.getByLabelText("Java code")).toBeInTheDocument();
    await waitFor(() => expect(container.querySelector(".hljs-keyword")).not.toBeNull());
  });

  it("numbers blank markers from a given start", () => {
    render(<CodeBlock code="for i in ___(___):" numberedBlanks firstBlank={2} />);
    expect(screen.getByLabelText("Code")).toHaveTextContent("for i in [2]([3]):");
  });

  it("never turns code into markup", async () => {
    const { container } = render(
      <CodeBlock code={'print("<img src=x onerror=alert(1)>")'} language="python" />,
    );
    await waitFor(() => expect(container.querySelector(".hljs-string")).not.toBeNull());
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByLabelText("Python code")).toHaveTextContent("<img src=x onerror=alert(1)>");
  });
});
