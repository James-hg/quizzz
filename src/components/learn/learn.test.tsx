// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GuidedView } from "@/server/guided/service";
import type { LessonView } from "@/server/lessons/service";
import { GuidedExample } from "./GuidedExample";
import { LearnTopic } from "./LearnTopic";
import { TopicLesson } from "./TopicLesson";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockReset();
});

const activity = (over: Partial<GuidedView> = {}): GuidedView => ({
  id: "g1",
  questionId: "q1",
  courseId: "c1",
  prompt: "Sum a list",
  codeSnippet: null,
  methodLabel: "Loop",
  level: 1,
  kind: "faded_example",
  status: "active",
  misses: 0,
  canFade: true,
  remaining: 1,
  steps: [
    { instruction: "Start at zero", state: "shown", code: "total = 0", explanation: "Nothing yet" },
    { instruction: "Add each", state: "blank", code: null, explanation: null },
  ],
  ...over,
});

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body);

describe("GuidedExample", () => {
  it("takes one step, says when it is wrong, and offers a new problem at the end", async () => {
    const done = activity({
      status: "completed",
      remaining: 0,
      canFade: false,
      steps: [
        activity().steps[0]!,
        { instruction: "Add each", state: "answered", code: "total += x", explanation: "" },
      ],
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ matched: false, activity: activity() }))
      .mockResolvedValueOnce(Response.json({ matched: true, activity: done }))
      .mockResolvedValueOnce(Response.json({ sessionId: null }));
    vi.stubGlobal("fetch", fetch);
    render(<GuidedExample initial={activity()} language="python" />);
    const input = screen.getByLabelText("Your code for this step");
    fireEvent.change(input, { target: { value: "total -= x" } });
    fireEvent.click(screen.getByRole("button", { name: "Check step" }));
    await waitFor(() => expect(screen.getByText(/Not quite/)).toBeTruthy());

    fireEvent.change(input, { target: { value: "total += x" } });
    fireEvent.click(screen.getByRole("button", { name: "Check step" }));
    await waitFor(() => expect(screen.getByText("That step works.")).toBeTruthy());
    // Each answer has its own key.
    expect(bodyOf(fetch.mock.calls[0]!).idempotencyKey).not.toBe(
      bodyOf(fetch.mock.calls[1]!).idempotencyKey,
    );

    fireEvent.click(screen.getByRole("button", { name: "Try a new problem on your own" }));
    await waitFor(() => expect(screen.getByText(/no other question like this/)).toBeTruthy());
  });
});

const lesson = (over: Partial<LessonView> = {}): LessonView =>
  ({
    id: "l1",
    courseId: "c1",
    conceptId: "t1",
    topic: "Slicing",
    language: "python",
    phase: "predicting",
    checkDueAt: null,
    material: [],
    predictions: [
      {
        id: "p1",
        question: {
          questionId: "q1",
          type: "short_answer",
          prompt: "What is 'abcd'[1:3]?",
          codeSnippet: null,
          image: null,
          options: [],
        },
        answer: null,
        response: null,
        resolution: null,
      },
    ],
    ...over,
  }) as unknown as LessonView;

describe("TopicLesson", () => {
  it("lets a prediction be skipped or unknown, then resolves each one before finishing", async () => {
    const answered = {
      ...lesson().predictions[0]!,
      answer: "predicted" as const,
      response: { kind: "text" as const, text: "bcd" },
    };
    const learning = lesson({
      phase: "learning",
      predictions: [answered],
      material: [
        { id: "s1", text: "A slice stops before its end.", filename: "notes.md", location: "" },
      ] as never,
    });
    const resolved = lesson({
      phase: "learning",
      predictions: [
        {
          ...answered,
          resolution: {
            correctAnswer: { kind: "text", accepted: ["bc"] },
            explanation: "",
            matched: "incorrect",
          },
        },
      ],
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ lesson: learning }))
      .mockResolvedValueOnce(Response.json({ lesson: resolved }));
    vi.stubGlobal("fetch", fetch);
    render(<TopicLesson initial={lesson()} />);
    expect(screen.getByRole("button", { name: "I don't know yet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skip" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your prediction"), { target: { value: "bcd" } });
    fireEvent.click(screen.getByRole("button", { name: "Save prediction" }));

    await waitFor(() => expect(screen.getByText("A slice stops before its end.")).toBeTruthy());
    const finish = screen.getByRole("button", { name: "Finish lesson" }) as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Check this one" }));
    await waitFor(() => expect(screen.getByText(/was different/)).toBeTruthy());
    expect(
      (screen.getByRole("button", { name: "Finish lesson" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(fetch.mock.calls[1]![0]).toBe("/api/lessons/l1/predictions/p1/resolve");
  });
});

describe("LearnTopic", () => {
  it("says why a topic cannot be learned yet", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ available: false, reason: "Needs notes." })),
    );
    render(<LearnTopic courseId="c1" topics={[{ id: "t1", name: "Slicing" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Learn a topic" }));
    await waitFor(() => expect(screen.getByText("Needs notes.")).toBeTruthy());
    expect(push).not.toHaveBeenCalled();
  });

  it("points to topics when there are none", () => {
    render(<LearnTopic courseId="c1" topics={[]} />);
    expect(screen.getByRole("link", { name: /Add topics/ })).toBeTruthy();
  });
});
