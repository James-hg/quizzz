import { describe, expect, it } from "vitest";
import { CHECK_NAMES, REQUIRED_CHECKS } from "@/server/content-checks/checks";
import { CHECK_LABEL, REQUIRED_CHECK_NAMES } from "./content-check-labels";

describe("content-check labels", () => {
  it("names every check the server runs", () => {
    expect(Object.keys(CHECK_LABEL).sort()).toEqual([...CHECK_NAMES].sort());
  });

  it("marks the same checks as required as the server does", () => {
    expect([...REQUIRED_CHECK_NAMES].sort()).toEqual([...REQUIRED_CHECKS].sort());
  });
});
