// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportedQuestions } from "../review/ReportedQuestions";
import { AnswerList } from "./AnswerList";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const answer = {
  attemptId: "a1",
  questionId: "q1",
  prompt: "First?",
  pass: 1,
  outcome: "incorrect" as const,
  override: null,
  reported: false,
  canOverride: true,
};

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body);

describe("AnswerList", () => {
  it("disputes a grade only with a reason", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({}));
    vi.stubGlobal("fetch", fetch);
    const onChanged = vi.fn();
    render(<AnswerList answers={[answer]} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole("button", { name: "Disagree with the grade" }));
    const send = screen.getByRole("button", { name: "Change the grade" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Why?"), { target: { value: "Same thing" } });
    fireEvent.click(send);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetch.mock.calls[0]![0]).toBe("/api/attempts/a1/override");
    expect(bodyOf(fetch.mock.calls[0]!)).toEqual({ outcome: "correct", reason: "Same thing" });
  });

  it("offers no dispute where the grade is fixed, but still a report", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({}));
    vi.stubGlobal("fetch", fetch);
    render(<AnswerList answers={[{ ...answer, canOverride: false }]} onChanged={() => {}} />);
    expect(screen.queryByRole("button", { name: "Disagree with the grade" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Report a problem" }));
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => expect(screen.getByText(/out of practice/)).toBeTruthy());
    expect(fetch.mock.calls[0]![0]).toBe("/api/questions/q1/reports");
  });
});

describe("ReportedQuestions", () => {
  it("allows 'fixed' only after an edit", () => {
    render(
      <ReportedQuestions
        reports={[
          {
            id: "r1",
            questionId: "q1",
            reason: "unclear",
            details: "Which list?",
            prompt: "First?",
            setId: "s1",
            setTitle: "Week 1",
            edited: false,
          },
        ]}
      />,
    );
    expect((screen.getByRole("button", { name: "I fixed it" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: /put it back/ })).toBeTruthy();
  });
});
