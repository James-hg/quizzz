import { describe, expect, it } from "vitest";
import { nextLevel, startLevel } from "./policy";

describe("fading policy", () => {
  it("starts with a full example and gives less as the topic is recalled", () => {
    expect([0, 1, 2, 3, 4].map((n) => startLevel(n, 6))).toEqual([0, 2, 4, 4, 6]);
  });

  it("removes one step of support after success, up to only the plan", () => {
    expect(nextLevel({ level: 0, misses: 0, revealed: 0 }, 3)).toBe(1);
    expect(nextLevel({ level: 1, misses: 1, revealed: 0 }, 3)).toBe(2);
    expect(nextLevel({ level: 3, misses: 0, revealed: 0 }, 3)).toBe(3);
  });

  it("restores support after repeated difficulty, down to a full example", () => {
    expect(nextLevel({ level: 2, misses: 2, revealed: 0 }, 3)).toBe(1);
    expect(nextLevel({ level: 0, misses: 5, revealed: 2 }, 3)).toBe(0);
  });

  it("keeps the level when a step had to be shown", () => {
    expect(nextLevel({ level: 2, misses: 0, revealed: 1 }, 3)).toBe(2);
  });

  it("never exceeds the length of the solution", () => {
    expect(nextLevel({ level: 9, misses: 0, revealed: 0 }, 4)).toBe(4);
  });
});
