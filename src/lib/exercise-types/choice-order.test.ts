import { describe, expect, it } from "vitest";
import { keepsWrittenOrder, shownOptions, type ChoiceContext } from "./choice-order";

const question = (texts: string[], more: Partial<ChoiceContext> = {}): ChoiceContext => ({
  options: texts.map((text, i) => ({ id: `o${i}`, text })),
  prompt: "Which one?",
  explanation: null,
  ...more,
});
const four = question(["list", "tuple", "dict", "set"]);
const order = (q: ChoiceContext, seed: string) => shownOptions(q, seed).map((o) => o.id);

/** Fixed seeds, shaped like the real ones: session, question, try. */
const SEEDS = Array.from(
  { length: 4_000 },
  (_, i) => `0b7e3c52-1d5a-4a53-9d6f-${String(i).padStart(12, "0")}:q1:1`,
);

describe("shownOptions", () => {
  it("gives the same seed the same order, with every choice and its text", () => {
    expect(order(four, "a")).toEqual(order(four, "a"));
    expect([...shownOptions(four, "a")].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      four.options,
    );
  });

  it("does not change the question it was given", () => {
    shownOptions(four, "a");
    expect(four.options.map((o) => o.id)).toEqual(["o0", "o1", "o2", "o3"]);
  });

  it.each([2, 3, 4, 6])("puts each of %i choices in every place about equally often", (count) => {
    const q = question("abcdef".slice(0, count).split(""));
    const places = q.options.map(() => q.options.map(() => 0));
    for (const seed of SEEDS) {
      order(q, seed).forEach((id, place) => places[Number(id.slice(1))]![place]!++);
    }
    const even = SEEDS.length / count;
    for (const counts of places) {
      for (const n of counts) expect(Math.abs(n - even) / even).toBeLessThan(0.1);
    }
  });
});

describe("keepsWrittenOrder", () => {
  it.each([
    ["true and false", question(["True", "False"])],
    ["false and true, with full stops", question(["false.", "true."])],
    ["yes and no", question(["Yes", "No"])],
    ["all of the above", question(["1", "2", "All of the above"])],
    ["none of these", question(["1", "2", "none of these"])],
    ["none of the above", question(["1", "2", "None of the above."])],
    ["a choice about two others", question(["x", "y", "Both of these"])],
    ["all are correct", question(["x", "y", "All are correct"])],
    ["both A and B", question(["x", "y", "Both A and B"])],
    ["A and C", question(["x", "y", "z", "A and C"])],
    ["A, B and C", question(["x", "y", "z", "A, B, and C"])],
    ["an explanation that names a letter", question(["x", "y"], { explanation: "Answer: B" })],
    [
      "an explanation that says which option",
      question(["x", "y"], { explanation: "Option A would fail on an empty list." }),
    ],
    [
      "an explanation that counts places",
      question(["x", "y"], { explanation: "The second choice is a tuple." }),
    ],
    ["a prompt that counts places", question(["x", "y"], { prompt: "Are the first two options?" })],
    ...([
      "B is correct because it is the only one that changes.",
      "B is the correct one.",
      "(C) isn't right here.",
      "A and C are wrong.",
      "D is also the answer.",
      "The wrong one is D.",
      "Correct: B",
    ].map((explanation) => [explanation, question(["x", "y"], { explanation })]) as [
      string,
      ChoiceContext,
    ][]),
    [
      "a note on a wrong choice that names a letter",
      question(["x", "y"], { answerNotes: { choices: { o0: "B is right, not this." } } }),
    ],
  ])("keeps it for %s", (_name, q) => {
    expect(keepsWrittenOrder(q)).toBe(true);
    expect(order(q, "a")).toEqual(q.options.map((o) => o.id));
  });

  it.each([
    ["ordinary choices", four],
    ["the Python value None", question(["None", "0", "False"])],
    ["True and False among other choices", question(["True", "False", "None"])],
    ["code with and", question(["a and b", "a or b", "not a"])],
    ["text about all items", question(["all of the items", "no items", "one item"])],
    ["a prompt about an answer", question(["x", "y"], { prompt: "The answer is a list of what?" })],
    ["the word first", question(["the first element", "the last element"])],
    ["a variable called b", question(["x", "y"], { explanation: "Here b is wrong to reuse." })],
    ["a letter inside a word", question(["x", "y"], { explanation: "PI is correct to 2 places." })],
    ["a class named in passing", question(["x", "y"], { explanation: "A list is right here." })],
  ])("shuffles %s", (_name, q) => {
    expect(keepsWrittenOrder(q)).toBe(false);
  });
});
