import { describe, expect, it } from "vitest";
import type { Candidate } from "./index";
import { planMixed, type Contrast, type MixedPlan } from "./mixed";

const candidate = (id: string, topic: string, over: Partial<Candidate> = {}): Candidate => ({
  questionId: id,
  revisionId: `r-${id}`,
  questionSetId: "s",
  questionSetTitle: "Set",
  position: Number(id.replace(/\D/g, "")) || 0,
  due: null,
  scoredAttempts: 0,
  lastFirstTryMissed: false,
  topicIds: [topic],
  ...over,
});
const many = (prefix: string, topic: string, n: number) =>
  Array.from({ length: n }, (_, i) => candidate(`${prefix}${i + 1}`, topic));

const pair = (id: string, a: string, b: string): Contrast => ({
  id,
  a: { id: a, name: a },
  b: { id: b, name: b },
  clue: `${a} or ${b}`,
});

const plan = (input: Partial<Parameters<typeof planMixed>[0]>) =>
  planMixed({
    candidates: [...many("l", "loop", 4), ...many("r", "recursion", 4)],
    contrasts: [pair("c1", "loop", "recursion")],
    exposedTopics: new Set(["loop", "recursion"]),
    budgetMinutes: 20,
    estimatedSecondsPerItem: 120,
    ...input,
  });

const topicsOf = (p: MixedPlan) => p.items.map((i) => p.meta[i.questionId]!.conceptId);

describe("planMixed", () => {
  it("puts one question of each side together, in an A B B A pattern", () => {
    const result = plan({}) as MixedPlan;
    expect(topicsOf(result)).toEqual([
      "loop",
      "recursion",
      "recursion",
      "loop",
      "loop",
      "recursion",
      "recursion",
      "loop",
    ]);
    expect(new Set(result.items.map((i) => i.questionId)).size).toBe(8);
  });

  it("never asks one topic more than twice in a row", () => {
    const result = plan({
      candidates: [...many("l", "loop", 4), ...many("r", "recursion", 6), ...many("d", "dict", 4)],
      contrasts: [pair("c1", "loop", "recursion"), pair("c2", "dict", "recursion")],
      exposedTopics: new Set(["loop", "recursion", "dict"]),
    }) as MixedPlan;
    const topics = topicsOf(result);
    for (let i = 2; i < topics.length; i++) {
      expect(new Set(topics.slice(i - 2, i + 1)).size).toBeGreaterThan(1);
    }
    for (let i = 0; i + 1 < topics.length; i += 2) expect(topics[i]).not.toBe(topics[i + 1]);
  });

  it("asks for the method on some questions, not all", () => {
    const result = plan({}) as MixedPlan;
    const asked = result.items.map((i) => result.meta[i.questionId]!.askMethod);
    expect(asked).toEqual([true, false, false, true, false, false, true, false]);
  });

  it("starts with due and unseen questions and keeps a slot for other due reviews", () => {
    const due = { reason: "x", daysOverdue: 2, relearning: false };
    const result = plan({
      candidates: [
        ...many("l", "loop", 3),
        candidate("l9", "loop", { due, scoredAttempts: 1 }),
        ...many("r", "recursion", 4),
        candidate("z1", "other", { due, scoredAttempts: 1 }),
      ],
    }) as MixedPlan;
    expect(result.items[0]!.questionId).toBe("l9");
    expect(result.items[4]!.questionId).toBe("z1");
    expect(result.meta.z1).toBeUndefined();
  });

  it("leaves out a question tagged with both sides", () => {
    const result = plan({
      candidates: [
        ...many("l", "loop", 2),
        ...many("r", "recursion", 2),
        candidate("b1", "loop", { topicIds: ["loop", "recursion"] }),
      ],
    }) as MixedPlan;
    expect(result.items.map((i) => i.questionId)).not.toContain("b1");
  });

  it.each([
    ["no accepted contrast", { contrasts: [] }, /no accepted pairs/],
    ["a topic never practised", { exposedTopics: new Set(["loop"]) }, /first/],
    [
      "one question on a side",
      { candidates: [...many("l", "loop", 4), ...many("r", "recursion", 1)] },
      /at least 2 questions/,
    ],
  ])("reports not enough variety for %s instead of filling the session", (_, input, reason) => {
    const result = plan(input);
    expect(result).toMatchObject({ limitation: "not_enough_variety" });
    expect("details" in result && result.details.reasons.join(" ")).toMatch(reason);
    expect("items" in result).toBe(false);
  });
});
