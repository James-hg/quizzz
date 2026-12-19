import { describe, expect, it } from "vitest";
import { outputMatches, returnMatches, tidyTraceback } from "./compare";

describe("outputMatches", () => {
  it("exact keeps trailing spaces but unifies line endings", () => {
    expect(outputMatches("a\r\nb", "a\nb", "exact")).toBe(true);
    expect(outputMatches("a \nb", "a\nb", "exact")).toBe(false);
  });
  it("trimmed ignores trailing spaces and blank lines at the end", () => {
    expect(outputMatches("a  \nb\n\n", "a\nb", "trimmed")).toBe(true);
    expect(outputMatches("a\nb c", "a\nb  c", "trimmed")).toBe(false);
  });
  it("float accepts numbers that are close, and still needs the same words", () => {
    expect(outputMatches("area: 3.1415927", "area: 3.14159265", "float")).toBe(true);
    expect(outputMatches("area: 3.2", "area: 3.14", "float")).toBe(false);
    expect(outputMatches("volume: 1", "area: 1", "float")).toBe(false);
  });
});

describe("returnMatches", () => {
  it("compares JSON values, treating a tuple like a list", () => {
    expect(returnMatches("[3,[1,2]]", [3, [1, 2]], "exact")).toBe(true);
    expect(returnMatches('{"a":1,"b":2}', { b: 2, a: 1 }, "exact")).toBe(true);
    expect(returnMatches("3", "3", "exact")).toBe(false);
  });
  it("float compares numbers with a tolerance, exact does not", () => {
    expect(returnMatches("0.30000000000000004", 0.3, "float")).toBe(true);
    expect(returnMatches("0.30000000000000004", 0.3, "exact")).toBe(false);
  });
  it("is false for no value or a value that is not JSON", () => {
    expect(returnMatches(undefined, 1, "exact")).toBe(false);
    expect(returnMatches("<object>", "<object>", "exact")).toBe(false);
  });
});

describe("tidyTraceback", () => {
  it("drops the interpreter's own frames", () => {
    const raw =
      'Traceback (most recent call last):\n  File "/lib/pyodide.py", line 1\n  File "main.py", line 3, in <module>\nNameError: x';
    expect(tidyTraceback(raw)).toBe(
      'Traceback (most recent call last):\n  File "main.py", line 3, in <module>\nNameError: x',
    );
    expect(tidyTraceback("plain")).toBe("plain");
  });
});
