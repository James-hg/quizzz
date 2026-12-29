import { describe, expect, it } from "vitest";
import { contentToRevision, questionContentSchema, revisionToContentInput } from "@/lib/schemas";

const revisionOf = (content: object) => contentToRevision(questionContentSchema.parse(content));
const choice = {
  type: "mcq_single",
  prompt: "Which?",
  options: [
    { id: "a", text: "A stack" },
    { id: "b", text: "A queue" },
  ],
  correctOptionIds: ["b"],
};
const blanks = { type: "fill_blank", prompt: "___ x", blanks: [["for"]] };

describe("notes in question content", () => {
  it("leaves a question without notes as it was", () => {
    const revision = revisionOf(choice);
    expect(revision.answerNotes).toBeNull();
    expect(revisionToContentInput(revision)).not.toHaveProperty("choiceNotes");
  });

  it("keeps notes on wrong choices that exist, and drops empty ones", () => {
    const choiceNotes = { a: "  Newest first. ", b: "right choice", gone: "no such choice" };
    const revision = revisionOf({ ...choice, choiceNotes });
    expect(revision.answerNotes).toEqual({ choices: { a: "Newest first." } });
    expect(revisionOf({ ...choice, choiceNotes: { a: "  " } }).answerNotes).toBeNull();
    expect(revisionToContentInput(revision)).toMatchObject({
      choiceNotes: { a: "Newest first." },
    });
  });

  it("drops the note of a blank that does not exist", () => {
    const wrongBlankAnswers = [
      { blank: 0, answer: "while", note: "A condition." },
      { blank: 1, answer: "of", note: "No such blank." },
    ];
    expect(revisionOf({ ...blanks, wrongBlankAnswers }).answerNotes).toEqual({
      answers: [wrongBlankAnswers[0]],
    });
  });

  it("refuses a note that is too long, or a wrong answer without one", () => {
    const long = questionContentSchema.safeParse({
      ...choice,
      choiceNotes: { a: "x".repeat(501) },
    });
    const empty = questionContentSchema.safeParse({
      type: "short_answer",
      prompt: "?",
      accepted: ["len"],
      wrongAnswers: [{ answer: "size", note: " " }],
    });
    expect([long.success, empty.success]).toEqual([false, false]);
  });
});
