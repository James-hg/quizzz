// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OwnerQuestionView } from "@/lib/client/types";
import { draftFromQuestion, draftToInput, emptyDraft, withoutBlank } from "./draft";
import { QuestionForm } from "./QuestionForm";

afterEach(cleanup);

function setup(initial = emptyDraft()) {
  const onSubmit = vi.fn();
  render(<QuestionForm initial={initial} submitLabel="Save question" onSubmit={onSubmit} />);
  const save = () => user.click(screen.getByRole("button", { name: "Save question" }));
  const user = userEvent.setup();
  return { onSubmit, user, save };
}

const saved = (over: Partial<OwnerQuestionView>): OwnerQuestionView => ({
  id: "q1",
  questionSetId: "s1",
  position: 0,
  status: "active",
  revisionId: "r1",
  revisionNumber: 1,
  type: "mcq_single",
  prompt: "Which one?",
  codeSnippet: null,
  options: [
    { id: "o1", text: "A stack" },
    { id: "o2", text: "A queue" },
    { id: "o3", text: "A tree" },
  ],
  answerKey: { kind: "options", correctOptionIds: ["o2"] },
  explanation: null,
  origin: "original",
  evidenceStatus: "human_reviewed",
  ...over,
});

describe("notes on wrong choices", () => {
  const withNotes = () =>
    draftFromQuestion(
      saved({ answerNotes: { choices: { o1: "Newest first.", o3: "No order." } } }),
    );

  it("offers a note under each wrong choice only, filled from the question", () => {
    setup(withNotes());
    expect(screen.getByLabelText("Note for option 1")).toHaveValue("Newest first.");
    expect(screen.queryByLabelText("Note for option 2")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Note for option 3")).toHaveValue("No order.");
  });

  it("can be written with the keyboard alone", async () => {
    const { onSubmit, user } = setup(draftFromQuestion(saved({})));
    screen.getByLabelText("Option 1 text").focus();
    await user.tab(); // Remove option 1
    await user.tab(); // its note
    expect(screen.getByLabelText("Note for option 1")).toHaveFocus();
    await user.keyboard("Newest first.");
    screen.getByRole("button", { name: "Save question" }).focus();
    await user.keyboard("{Enter}");
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ choiceNotes: { o1: "Newest first." } });
  });

  it("removes a removed choice's note, even when its id is used again", async () => {
    const { onSubmit, user, save } = setup(withNotes());
    await user.click(screen.getByRole("button", { name: "Remove option 3" }));
    await user.click(screen.getByRole("button", { name: "Add option" }));
    expect(screen.getByLabelText("Note for option 3")).toHaveValue("");
    await user.type(screen.getByLabelText("Option 3 text"), "A heap");
    await save();
    expect(onSubmit.mock.calls[0]![0].choiceNotes).toEqual({ o1: "Newest first." });
  });

  it("sends an empty set of notes when the last one is cleared, so the edit removes it", () => {
    expect(draftToInput({ ...withNotes(), choiceNotes: {} })).toMatchObject({ choiceNotes: {} });
  });
});

describe("common wrong answers", () => {
  const typed = (over: Partial<OwnerQuestionView> = {}) =>
    draftFromQuestion(
      saved({
        type: "short_answer",
        options: [],
        answerKey: { kind: "text", accepted: ["len"], caseSensitive: false },
        ...over,
      }),
    );

  it("are added, filled in and removed", async () => {
    const { onSubmit, user, save } = setup(typed());
    await user.click(screen.getByRole("button", { name: "Add a common wrong answer" }));
    await user.type(screen.getByLabelText("Wrong answer 1"), "size");
    await user.type(screen.getByLabelText("Note for wrong answer 1"), "Lists have no size.");
    await user.click(screen.getByRole("button", { name: "Add a common wrong answer" }));
    await save();
    // The second row was left empty, so it is not a note.
    expect(onSubmit.mock.calls[0]![0].wrongAnswers).toEqual([
      { answer: "size", note: "Lists have no size." },
    ]);

    await user.click(screen.getByRole("button", { name: "Remove wrong answer 1" }));
    await save();
    expect(onSubmit.mock.calls[1]![0].wrongAnswers).toEqual([]);
  });

  it("need both the answer and the note", async () => {
    const { onSubmit, user, save } = setup(typed());
    await user.click(screen.getByRole("button", { name: "Add a common wrong answer" }));
    await user.type(screen.getByLabelText("Wrong answer 1"), "size");
    await save();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText(/needs both the answer and a note/).length).toBeGreaterThan(0);
  });

  it("belong to a blank and move with it when an earlier blank is removed", async () => {
    const draft = typed({
      type: "fill_blank",
      answerKey: { kind: "blanks", blanks: [["for"], ["in"]], caseSensitive: false },
      answerNotes: {
        answers: [
          { blank: 0, answer: "while", note: "A condition." },
          { blank: 1, answer: "of", note: "JavaScript." },
        ],
      },
    });
    const { onSubmit, user, save } = setup(draft);
    expect(screen.getByLabelText("Blank for wrong answer 2")).toHaveValue("1");
    await user.click(screen.getByRole("button", { name: "Remove blank 1" }));
    expect(screen.getByLabelText("Blank for wrong answer 1")).toHaveValue("0");
    await save();
    expect(onSubmit.mock.calls[0]![0].wrongBlankAnswers).toEqual([
      { blank: 0, answer: "of", note: "JavaScript." },
    ]);
  });

  it("moves notes up past a removed blank", () => {
    const rows = [0, 1, 2].map((blank) => ({ blank, answer: `${blank}`, note: "n" }));
    expect(withoutBlank(rows, 1).map((r) => [r.answer, r.blank])).toEqual([
      ["0", 0],
      ["2", 1],
    ]);
  });
});
