import { describe, expect, it } from "vitest";
import { questionEvidence, summarize, type AttemptFact } from "./evidence";

const fact = (day: string, over: Partial<AttemptFact> = {}, hour = 10): AttemptFact => ({
  pass: 1,
  outcome: "correct",
  role: "scored",
  checker: "server",
  assisted: false,
  day,
  at: new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`),
  current: true,
  ...over,
});

describe("questionEvidence", () => {
  it("is not practiced without answers", () => {
    expect(questionEvidence([])).toMatchObject({ state: "not_practiced", attempts: 0 });
  });

  it.each([
    ["help", { assisted: true }],
    ["a retry", { pass: 2 }],
    ["practice", { role: "practice" }],
    ["self-checked code", { checker: "self" as const, role: "practice" }],
    ["a wrong answer", { outcome: "incorrect" as const }],
    ["an unchecked answer", { outcome: "uncertain" as const }],
  ])("never counts %s as independent", (_, over) => {
    expect(questionEvidence([fact("2027-01-01", over)])).toMatchObject({
      state: "with_support",
      independent: 0,
    });
  });

  it("needs a later day for a delayed recall", () => {
    expect(questionEvidence([fact("2027-01-01"), fact("2027-01-01", {}, 15)]).state).toBe(
      "independent",
    );
    expect(questionEvidence([fact("2027-01-01"), fact("2027-01-03")]).state).toBe("delayed_recall");
    // Seen earlier the same day: not a delayed check.
    expect(
      questionEvidence([
        fact("2027-01-01"),
        fact("2027-01-03", { outcome: "incorrect" }, 8),
        fact("2027-01-03", {}, 9),
      ]).state,
    ).toBe("independent");
  });

  it("sets answers to an old answer key aside", () => {
    const evidence = questionEvidence([fact("2027-01-01", { current: false })]);
    expect(evidence).toMatchObject({ state: "not_practiced", outdated: 1, independent: 0 });
  });

  it("keeps self-checked passes apart", () => {
    const evidence = questionEvidence([fact("2027-01-01", { checker: "self", role: "practice" })]);
    expect(evidence).toMatchObject({ selfChecked: 1, independent: 0 });
  });
});

describe("summarize", () => {
  it("counts a new problem only when the group was practiced on an earlier day", () => {
    const old = questionEvidence([fact("2027-01-01", { outcome: "incorrect" })]);
    const sameDay = questionEvidence([fact("2027-01-01")]);
    const later = questionEvidence([fact("2027-01-05")]);
    const untouched = questionEvidence([]);
    const summary = summarize([old, sameDay, later, untouched]);
    expect(summary).toMatchObject({
      questions: 4,
      newProblems: 1,
      states: { not_practiced: 1, with_support: 1, independent: 2, delayed_recall: 0 },
    });
    expect(summarize([later]).newProblems).toBe(0);
  });
});
