// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TopicsManager, type TopicView } from "./TopicsManager";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const topic = (over: Partial<TopicView>): TopicView => ({
  id: "t1",
  name: "Loops",
  description: "",
  methodTags: [],
  origin: "manual",
  approved: true,
  questionCount: 0,
  suggestedQuestionCount: 0,
  ...over,
});

let calls: { url: string; method?: string; body: unknown }[];

beforeEach(() => {
  calls = [];
  refresh.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const questions = [
  { id: "q1", prompt: "When do you use a for loop?", tags: [] },
  { id: "q2", prompt: "What does recursion need?", tags: [{ conceptId: "t2", approved: true }] },
];

describe("TopicsManager", () => {
  it("shows AI suggestions apart, labelled as suggestions, and accepts one", async () => {
    render(
      <TopicsManager
        courseId="c1"
        questions={questions}
        overview={{
          concepts: [
            topic({}),
            topic({ id: "t2", name: "Recursion", origin: "ai_proposed", approved: false }),
          ],
          contrasts: [],
        }}
      />,
    );
    const suggested = screen.getByRole("region", { name: "Suggested by the AI" });
    expect(suggested).toHaveTextContent("Recursion");
    expect(suggested).toHaveTextContent("AI suggestion");
    expect(suggested).not.toHaveTextContent("Loops");

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls[0]).toEqual({
      url: "/api/courses/c1/concepts/t2",
      method: "PATCH",
      body: { approve: true },
    });
  });

  it("will not add a contrast without a clue", async () => {
    render(
      <TopicsManager
        courseId="c1"
        questions={[]}
        overview={{ concepts: [topic({}), topic({ id: "t2", name: "Recursion" })], contrasts: [] }}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("First topic"), "t1");
    await userEvent.selectOptions(screen.getByLabelText("Second topic"), "t2");
    const add = screen.getByRole("button", { name: "Add pair" });
    expect(add).toBeDisabled();
    await userEvent.type(
      screen.getByLabelText(/How to tell them apart \(required\)/),
      "Calls itself",
    );
    expect(add).toBeEnabled();
    await userEvent.click(add);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      url: "/api/courses/c1/contrasts",
      method: "POST",
      body: { conceptAId: "t1", conceptBId: "t2", distinguishingClue: "Calls itself" },
    });
  });

  it("tags a question by ticking a topic, keeping the topics it already has", async () => {
    render(
      <TopicsManager
        courseId="c1"
        questions={questions}
        overview={{ concepts: [topic({}), topic({ id: "t2", name: "Recursion" })], contrasts: [] }}
      />,
    );
    const second = screen.getByRole("group", { name: /What does recursion need/ });
    await userEvent.click(screen.getAllByRole("checkbox", { name: "Loops" })[1]!);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(second).toBeTruthy();
    expect(calls[0]).toEqual({
      url: "/api/questions/q2/concepts",
      method: "PUT",
      body: {
        concepts: [
          { conceptId: "t2", role: "primary" },
          { conceptId: "t1", role: "primary" },
        ],
      },
    });
  });
});
