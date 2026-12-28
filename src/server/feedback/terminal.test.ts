import { describe, expect, it } from "vitest";
import { formatFeedback, printable } from "./terminal";

const row = {
  id: "3f0c1a52-9a55-4a1e-8b7b-2f7f3f2f9a10",
  kind: "broken" as const,
  message: "Run does nothing",
  page: "/try",
  browser: "Firefox 140 on Linux",
  release: "abc1234",
  status: "new" as const,
  reply: null,
  createdAt: new Date("2027-01-05T17:30:00Z"),
  email: null,
};

describe("printing a student's text", () => {
  it("removes control characters and anything that reorders a line", () => {
    const hostile = "\u001b[2Jred\u0007\u009b31m\u0000 \u202egnp.exe\tend";
    expect(printable(hostile)).toBe("[2Jred31m gnp.exe end");
    expect(printable("emoji stay together 👩‍💻")).toBe("emoji stay together 👩‍💻");
  });

  it("indents new lines, so a message cannot look like another entry", () => {
    expect(printable("one\r\n[New] An idea\u2028two\rthree")).toBe(
      "one\n  [New] An idea\n  two\n  three",
    );
  });

  it("cleans every field that holds text someone typed", () => {
    const text = formatFeedback({
      ...row,
      message: "a\u001bb",
      reply: "c\u001bd",
      email: "e\u001bf@example.test",
      page: "/g\u001bh",
    });
    expect(text).not.toContain("\u001b");
    expect(text).toContain("ab");
    expect(text).toContain("your reply: cd");
    expect(text).toContain("may email: ef@example.test");
    expect(text).toContain("/gh · Firefox 140 on Linux · release abc1234");
  });

  it("shows the status, kind, time and id", () => {
    expect(formatFeedback(row)).toBe(
      [
        "[New] Something is broken · 2027-01-05 17:30 UTC",
        "  Run does nothing",
        "  /try · Firefox 140 on Linux · release abc1234",
        "  id 3f0c1a52-9a55-4a1e-8b7b-2f7f3f2f9a10",
      ].join("\n"),
    );
  });
});
