import { z } from "zod";
import { baseContent, commonColumns, commonInput, defineExerciseType } from "./shared";

/**
 * Parsons problems: the student puts the lines of a solution in order (and, where it matters,
 * indents them), possibly with distractor lines that do not belong.
 *
 * Line ids are chosen by the author's editor (random), never derived from the position, so an id
 * says nothing about where a line goes. The stored `exercise` lists lines sorted by id, and play
 * shows them shuffled; neither reveals the order or which lines are distractors.
 */

const lineId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "line ids are short letters and digits");
const lineText = z
  .string()
  .max(500)
  .refine((t) => t.trim().length > 0, "lines need text");
const indent = z.number().int().min(0).max(8);

const order = z.object({
  lineIds: z.array(lineId).min(2),
  indents: z.array(indent).optional(),
});

export const parsonsContent = z
  .object({
    type: z.literal("parsons"),
    ...baseContent,
    /** The solution, in order, with each line's indent level. */
    lines: z
      .array(z.object({ id: lineId, text: lineText, indent }))
      .min(2, "a Parsons problem needs at least 2 lines")
      .max(40),
    /** Lines that do not belong in the solution. */
    distractors: z
      .array(z.object({ id: lineId, text: lineText }))
      .max(20)
      .default([]),
    /** Indentation is part of the answer (true for Python). */
    indentMatters: z.boolean().default(true),
    /** Other valid orders of the same lines (for example two independent statements swapped). */
    alternatives: z.array(order).max(10).default([]),
  })
  .superRefine((value, ctx) => {
    const solutionIds = value.lines.map((l) => l.id);
    const all = [...solutionIds, ...value.distractors.map((d) => d.id)];
    if (new Set(all).size !== all.length) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: "line ids must be unique" });
    }
    const sorted = [...solutionIds].sort().join("\n");
    value.alternatives.forEach((alt, i) => {
      if ([...alt.lineIds].sort().join("\n") !== sorted) {
        ctx.addIssue({
          code: "custom",
          path: ["alternatives", i],
          message: "an alternative must use exactly the solution's lines",
        });
      }
      if (alt.indents && alt.indents.length !== alt.lineIds.length) {
        ctx.addIssue({
          code: "custom",
          path: ["alternatives", i, "indents"],
          message: "one indent per line",
        });
      }
    });
  });

/** The `exercise` column: every line (solution and distractors) sorted by id, no order. */
export const parsonsExercise = z.object({
  lines: z.array(z.object({ id: lineId, text: lineText })).min(2),
  indentMatters: z.boolean(),
});
export type ParsonsExercise = z.infer<typeof parsonsExercise>;

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A small deterministic PRNG (mulberry32) so a session always shows the same shuffle. */
function seededRandom(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The lines as play shows them: shuffled with a seed (the session item), and never in a valid
 * solution order, which would hand the student the answer.
 */
export function shuffleParsonsLines(
  lines: { id: string; text: string }[],
  seed: string,
  solutions: string[][],
): { id: string; text: string }[] {
  const random = seededRandom(seed);
  const result = [...lines];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  // Never show a valid solution as the starting order, not even with distractors mixed in: a
  // student who spots the distractors would then have the order. So only the solution lines'
  // order counts. Rotating moves the first line to the end, which changes that order whenever
  // the first line is a solution line, so a few rotations always get out of a valid order.
  const inSolution = new Set(solutions.flat());
  const isSolution = () => {
    const ids = result
      .map((l) => l.id)
      .filter((id) => inSolution.has(id))
      .join("\n");
    return solutions.some((s) => s.join("\n") === ids);
  };
  for (let tries = 0; tries < result.length && isSolution(); tries++) result.push(result.shift()!);
  return result;
}

export const parsons = defineExerciseType({
  type: "parsons",
  label: "Put the lines in order (Parsons)",
  responseKind: "order",
  answerKeyKind: "order",
  usesOptions: false,
  // Rewriting a Parsons problem means rewriting its lines and order; the assistant does not do that.
  aiRewrite: false,
  contentSchema: parsonsContent,
  exerciseSchema: parsonsExercise,
  toRevision: (content) => ({
    ...commonColumns(content),
    options: [],
    answerKey: {
      kind: "order",
      lineIds: content.lines.map((l) => l.id),
      indents: content.lines.map((l) => l.indent),
      indentMatters: content.indentMatters ?? true,
      ...((content.alternatives ?? []).length > 0
        ? {
            alternatives: (content.alternatives ?? []).map((a) => ({
              lineIds: a.lineIds,
              // Without its own indents, an alternative keeps each line's solution indent.
              indents:
                a.indents ??
                a.lineIds.map((id) => content.lines.find((l) => l.id === id)?.indent ?? 0),
            })),
          }
        : {}),
    },
    exercise: {
      lines: [
        ...content.lines.map(({ id, text }) => ({ id, text })),
        ...(content.distractors ?? []).map(({ id, text }) => ({ id, text })),
      ].sort(byId),
      indentMatters: content.indentMatters ?? true,
    } satisfies ParsonsExercise,
  }),
  toContentInput: (revision) => {
    const key = revision.answerKey;
    const exercise = parsonsExercise.safeParse(revision.exercise);
    if (key.kind !== "order" || !exercise.success) {
      return { ...commonInput(revision), lines: [], distractors: [] };
    }
    const text = new Map(exercise.data.lines.map((l) => [l.id, l.text]));
    const inSolution = new Set(key.lineIds);
    return {
      ...commonInput(revision),
      lines: key.lineIds.map((id, i) => ({
        id,
        text: text.get(id) ?? "",
        indent: key.indents[i] ?? 0,
      })),
      distractors: exercise.data.lines.filter((l) => !inSolution.has(l.id)),
      indentMatters: exercise.data.indentMatters,
      alternatives: (key.alternatives ?? []).map((a) => ({
        lineIds: a.lineIds,
        indents: a.indents,
      })),
    };
  },
  responseProblem: (revision, response) => {
    if (response.kind !== "order") return "This question takes lines in order.";
    const exercise = parsonsExercise.safeParse(revision.exercise);
    if (!exercise.success) return "This question has no lines to order.";
    const known = new Set(exercise.data.lines.map((l) => l.id));
    if (!response.lineIds.every((id) => known.has(id)))
      return "That line is not part of this question.";
    if (new Set(response.lineIds).size !== response.lineIds.length)
      return "Use each line at most once.";
    if (response.indents.length !== response.lineIds.length) return "Give one indent per line.";
    if (response.lineIds.length === 0) return "Place at least one line.";
    return null;
  },
  // Shuffled lines and whether indentation counts. The seed comes from the session item, so a
  // reload shows the same order and two sessions differ.
  playExtras: (revision, context) => {
    const exercise = parsonsExercise.safeParse(revision.exercise);
    const key = revision.answerKey;
    if (!exercise.success) return {};
    const solutions =
      key.kind === "order" ? [key.lineIds, ...(key.alternatives ?? []).map((a) => a.lineIds)] : [];
    return {
      parsons: {
        lines: shuffleParsonsLines(exercise.data.lines, context?.seed ?? "", solutions),
        indentMatters: exercise.data.indentMatters,
      },
    };
  },
});
