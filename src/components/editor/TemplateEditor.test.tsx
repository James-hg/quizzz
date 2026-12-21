// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TemplateEditor } from "./TemplateEditor";
import { parseParameters, toTemplateDraft } from "./template-draft";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("template value lines", () => {
  it("reads ranges and choices, and writes them back", () => {
    const parsed = parseParameters("a = 10..40\n\nword = \"a, b\", 'c'\nn = 1, 2.5");
    expect(parsed).toEqual({
      ok: true,
      parameters: [
        { name: "a", min: 10, max: 40 },
        { name: "word", choices: ["a, b", "c"] },
        { name: "n", choices: [1, 2.5] },
      ],
    });
    if (!parsed.ok) return;
    const text = toTemplateDraft(
      { prompt: "p", parameters: parsed.parameters, answer: "a", distractors: [] },
      "",
    ).parameters;
    expect(parseParameters(text)).toEqual(parsed);
  });

  it("points at the line it cannot read", () => {
    expect(parseParameters("a = 1..2\nb is 3")).toEqual({ ok: false, line: "b is 3" });
    expect(parseParameters("a = cat, dog")).toEqual({ ok: false, line: "a = cat, dog" });
  });
});

describe("TemplateEditor", () => {
  it("saves a template, shows the computed example and then offers to make variants", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        example: { prompt: "print(12 // 5)", answer: "2", distractors: [] },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    render(<TemplateEditor questionId="q1" prompt="print(9 // 2)" template={null} variants={[]} />);
    expect(screen.queryByRole("button", { name: "Make variants" })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Question, with/), {
      target: { value: "print({a} // 5)" },
    });
    fireEvent.change(screen.getByLabelText(/Values, one per line/), {
      target: { value: "a = 10..40" },
    });
    fireEvent.change(screen.getByLabelText(/Answer rule/), { target: { value: "a // 5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Make variants" })).toBeTruthy());
    expect(screen.getByText("print(12 // 5)")).toBeTruthy();
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toMatchObject({
      parameters: [{ name: "a", min: 10, max: 40 }],
      answer: "a // 5",
    });
  });
});
