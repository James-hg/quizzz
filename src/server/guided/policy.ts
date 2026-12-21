/**
 * How much support a guided example gives. Pure. `level` is the number of steps left blank, from
 * the end: 0 is a fully worked example, `steps` is only the plan. These are product parameters,
 * not claims about learning.
 */

/** Wrong step answers in one example after which the next one gives more support. */
export const MISSES_BEFORE_RESTORE = 2;

const clamp = (value: number, steps: number) => Math.max(0, Math.min(steps, value));

/** The first example of a topic, from how often the student has recalled it on their own. */
export function startLevel(independentCorrect: number, steps: number): number {
  if (independentCorrect <= 0) return 0;
  if (independentCorrect === 1) return Math.ceil(steps / 3);
  if (independentCorrect <= 3) return Math.ceil((steps * 2) / 3);
  return steps;
}

export type LastExample = { level: number; misses: number; revealed: number };

/**
 * After a finished example: one step less support after success, one more after repeated
 * difficulty. Asking for a step to be shown keeps the level where it is.
 */
export function nextLevel(last: LastExample, steps: number): number {
  if (last.misses >= MISSES_BEFORE_RESTORE) return clamp(last.level - 1, steps);
  if (last.revealed > 0) return clamp(last.level, steps);
  return clamp(last.level + 1, steps);
}
