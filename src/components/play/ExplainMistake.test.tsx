// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExplainMistake } from "./ExplainMistake";

const explanation = {
  id: "e1",
  attemptId: "a1",
  likelyThinking: "You may have counted from one.",
  whyItFails: "range(3) starts at 0.",
  checkNextTime: "Check where the range starts.",
  citations: [],
  sourceSupported: false,
  helpful: null,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ExplainMistake", () => {
  it("shows the explanation from the keyboard, labelled as AI-generated, and stores a rating", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(200, { explanation }))
      .mockResolvedValueOnce(json(200, { helpful: true }));
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    render(<ExplainMistake attemptId="a1" />);

    await user.tab();
    await user.keyboard("{Enter}");

    expect(await screen.findByText("range(3) starts at 0.")).toBeTruthy();
    expect(screen.getByText("AI-generated, may be wrong")).toBeTruthy();
    // Focus is not lost with the button that was pressed.
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Explanation" }));
    expect(fetch.mock.calls[0]![0]).toBe("/api/attempts/a1/explain");

    await user.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByText("Thanks.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Yes" }).getAttribute("aria-pressed")).toBe("true");
    expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({
      explanationId: "e1",
      helpful: true,
    });
  });

  it("asks once however fast it is pressed, and says briefly when AI cannot be used", async () => {
    let answer: (response: Response) => void = () => {};
    const fetch = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    render(<ExplainMistake attemptId="a1" />);

    await user.dblClick(screen.getByRole("button", { name: "Why was I wrong?" }));
    expect(fetch).toHaveBeenCalledTimes(1);

    answer(
      json(503, { error: { code: "ai_unavailable", message: "AI help is off on this server." } }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("AI help is off");
    // The button stays, to try again later.
    expect(screen.getByRole("button", { name: "Why was I wrong?" })).toBeTruthy();
  });
});
