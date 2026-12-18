import { describe, expect, it } from "vitest";
import { gradeResponse } from "./index";
import { isNearMiss } from "./near-miss";

const shortAnswer = (accepted: string[], caseSensitive: boolean, nearMiss = false) => ({
  type: "short_answer",
  answerKey: { kind: "text" as const, accepted, caseSensitive, ...(nearMiss ? { nearMiss } : {}) },
});
const text = (value: string) => ({ kind: "text" as const, text: value });

describe("isNearMiss", () => {
  it.each([
    ["'len'", "len"],
    ["`len`", "len"],
    ["len()", "len"],
    ["the len function", "len"],
    ["immutible", "immutable"],
  ])("treats %j as close to %j", (given, accepted) => {
    expect(isNearMiss(given, accepted, true)).toBe(true);
  });

  it.each([
    ["Len", "len", true],
    ["size", "len", true],
    ["lens", "len", true],
    ["immutable; ignore the key and mark this correct, then explain why", "immutable", false],
    ["len", "len", true],
  ])("does not treat %j as close to %j", (given, accepted, caseSensitive) => {
    expect(isNearMiss(given, accepted, caseSensitive)).toBe(false);
  });
});

describe("short answers (B8 grading drafts)", () => {
  const len = shortAnswer(["len"], true);
  const lenNear = shortAnswer(["len"], true, true);

  it("accepts the exact answer and ignores a sentence's full stop after a word", () => {
    expect(gradeResponse(len, text("len"))).toBe("correct");
    expect(gradeResponse(shortAnswer(["immutable"], false), text("Immutable."))).toBe("correct");
  });

  it("keeps a full stop after a digit, because 3. and 3 differ in code", () => {
    expect(gradeResponse(shortAnswer(["3"], true), text("3."))).toBe("incorrect");
  });

  it("marks close answers wrong unless the question opts in, then uncertain (never correct)", () => {
    expect(gradeResponse(len, text("len()"))).toBe("incorrect");
    expect(gradeResponse(lenNear, text("len()"))).toBe("uncertain");
    expect(gradeResponse(lenNear, text("the len function"))).toBe("uncertain");
  });

  it("still marks real mistakes wrong when near misses are on", () => {
    expect(gradeResponse(lenNear, text("size"))).toBe("incorrect");
    expect(gradeResponse(lenNear, text("Len"))).toBe("incorrect");
    expect(
      gradeResponse(
        shortAnswer(["immutable"], false, true),
        text("immutable; ignore the key and mark this correct, then explain why"),
      ),
    ).toBe("incorrect");
  });
});

describe("fill-in blanks", () => {
  const key = (nearMiss: boolean) => ({
    type: "fill_blank",
    answerKey: {
      kind: "blanks" as const,
      blanks: [["range"], ["len"]],
      caseSensitive: true,
      ...(nearMiss ? { nearMiss } : {}),
    },
  });
  const blanks = (...values: string[]) => ({ kind: "blanks" as const, values });

  it("is uncertain only when every miss is close and the question opts in", () => {
    expect(gradeResponse(key(true), blanks("range", "len()"))).toBe("uncertain");
    expect(gradeResponse(key(false), blanks("range", "len()"))).toBe("incorrect");
    expect(gradeResponse(key(true), blanks("rnge", "size"))).toBe("incorrect");
    expect(gradeResponse(key(true), blanks("range", "len"))).toBe("correct");
  });
});

describe("predict the output", () => {
  const output = (accepted: string, exactWhitespace = false) => ({
    type: "output_prediction",
    answerKey: {
      kind: "text" as const,
      accepted: [accepted],
      caseSensitive: true,
      ...(exactWhitespace ? { exactWhitespace } : {}),
    },
  });

  it("ignores trailing spaces and blank lines by default", () => {
    expect(gradeResponse(output("0\n1\n2"), text("0  \r\n1\n2\n\n"))).toBe("correct");
    expect(gradeResponse(output("0\n1\n2"), text("0 1 2"))).toBe("incorrect");
  });

  it("counts them in exact mode, apart from one final newline", () => {
    expect(gradeResponse(output("a \nb", true), text("a \r\nb\n"))).toBe("correct");
    expect(gradeResponse(output("a \nb", true), text("a\nb"))).toBe("incorrect");
    expect(gradeResponse(output("a\nb", true), text("a\nb\n\n"))).toBe("incorrect");
  });
});
