import { describe, expect, it } from "vitest";
import { safeNextPath } from "./next-path";

describe("safeNextPath", () => {
  it("accepts paths inside the app", () => {
    expect(safeNextPath("/join/abcdefgh2345")).toBe("/join/abcdefgh2345");
    expect(safeNextPath("/courses/x?tab=1")).toBe("/courses/x?tab=1");
  });
  it("refuses anything that could leave the app", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "evil.example",
      "javascript:alert(1)",
      "/a\nb",
      "",
      undefined,
      ["/x"],
      `/${"a".repeat(400)}`,
    ]) {
      expect(safeNextPath(bad), String(bad)).toBeNull();
    }
  });
});
