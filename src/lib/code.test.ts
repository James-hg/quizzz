import { describe, expect, it } from "vitest";
import { questionContentSchema } from "@/lib/schemas";
import { countBlankMarkers, numberBlanks } from "./code";

describe("blank markers", () => {
  it("counts runs of three or more underscores", () => {
    expect(countBlankMarkers("for i in ___(3): print(____)")).toBe(2);
    expect(countBlankMarkers("snake_case and __init__")).toBe(0);
    expect(countBlankMarkers(null)).toBe(0);
  });

  it("numbers markers, continuing from a given number", () => {
    expect(numberBlanks("a ___ b ___")).toBe("a [1] b [2]");
    expect(numberBlanks("x = ___", 3)).toBe("x = [3]");
    expect(numberBlanks("no markers")).toBe("no markers");
  });
});

describe("fill-in questions with markers", () => {
  const base = { type: "fill_blank", prompt: "Complete it." };

  it("accepts as many markers (prompt and code together) as blanks", () => {
    const ok = questionContentSchema.safeParse({
      ...base,
      prompt: "Fill ___ in.",
      codeSnippet: "for i in ___(3):",
      blanks: [["this"], ["range"]],
    });
    expect(ok.success).toBe(true);
  });

  it("refuses a mismatch, and allows questions without markers", () => {
    const bad = questionContentSchema.safeParse({
      ...base,
      codeSnippet: "for i in ___(3):",
      blanks: [["range"], ["extra"]],
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toContain("1 ___ marker but 2 blanks");
    expect(questionContentSchema.safeParse({ ...base, blanks: [["x"]] }).success).toBe(true);
  });
});
