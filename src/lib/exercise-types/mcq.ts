import { z } from "zod";
import { choiceNotesSchema, type AnswerNotes } from "@/lib/schemas/answer-notes";
import { optionSchema } from "@/lib/schemas/options";
import { baseContent, commonColumns, commonInput, defineExerciseType } from "./shared";

const optionList = z
  .array(optionSchema)
  .min(2, "needs at least 2 options")
  .max(10)
  .refine((options) => new Set(options.map((o) => o.id)).size === options.length, {
    message: "option ids must be unique",
  });

function checkCorrectIds(
  value: { options: { id: string }[]; correctOptionIds: string[] },
  ctx: z.RefinementCtx,
  exactlyOne: boolean,
) {
  const ids = new Set(value.options.map((o) => o.id));
  const unique = new Set(value.correctOptionIds);
  if (unique.size !== value.correctOptionIds.length) {
    ctx.addIssue({ code: "custom", path: ["correctOptionIds"], message: "duplicate correct ids" });
  }
  if (!value.correctOptionIds.every((id) => ids.has(id))) {
    ctx.addIssue({
      code: "custom",
      path: ["correctOptionIds"],
      message: "correct ids must match option ids",
    });
  }
  if (exactlyOne && value.correctOptionIds.length !== 1) {
    ctx.addIssue({
      code: "custom",
      path: ["correctOptionIds"],
      message: "single-answer questions need exactly 1 correct option",
    });
  }
  if (!exactlyOne && value.correctOptionIds.length < 1) {
    ctx.addIssue({
      code: "custom",
      path: ["correctOptionIds"],
      message: "needs at least 1 correct option",
    });
  }
}

export const mcqSingleContent = z
  .object({
    type: z.literal("mcq_single"),
    ...baseContent,
    options: optionList,
    correctOptionIds: z.array(z.string().min(1)),
    choiceNotes: choiceNotesSchema.optional(),
  })
  .superRefine((v, ctx) => checkCorrectIds(v, ctx, true));

export const mcqMultiContent = z
  .object({
    type: z.literal("mcq_multi"),
    ...baseContent,
    options: optionList,
    correctOptionIds: z.array(z.string().min(1)),
    choiceNotes: choiceNotesSchema.optional(),
  })
  .superRefine((v, ctx) => checkCorrectIds(v, ctx, false));

type McqContent = z.infer<typeof mcqSingleContent> | z.infer<typeof mcqMultiContent>;

/** Only wrong choices that still exist keep a note. */
function notesFor(content: McqContent): AnswerNotes | null {
  const correct = new Set(content.correctOptionIds);
  const choices = content.options.flatMap((o) => {
    const note = content.choiceNotes?.[o.id];
    return note && !correct.has(o.id) ? [[o.id, note] as const] : [];
  });
  return choices.length ? { choices: Object.fromEntries(choices) } : null;
}

function mcq<T extends "mcq_single" | "mcq_multi">(
  type: T,
  label: string,
  contentSchema: z.ZodType<McqContent & { type: T }>,
) {
  return defineExerciseType({
    type,
    label,
    responseKind: "options",
    answerKeyKind: "options",
    usesOptions: true,
    aiRewrite: true,
    contentSchema,
    exerciseSchema: z.null(),
    toRevision: (content) => ({
      ...commonColumns(content),
      options: content.options,
      answerKey: { kind: "options", correctOptionIds: content.correctOptionIds },
      exercise: null,
      answerNotes: notesFor(content),
    }),
    toContentInput: (revision) => ({
      ...commonInput(revision),
      options: revision.options,
      // An unresolved import has no correct ids yet: validation fails until the owner sets them.
      correctOptionIds:
        revision.answerKey.kind === "options" ? revision.answerKey.correctOptionIds : [],
      ...(revision.answerNotes?.choices ? { choiceNotes: revision.answerNotes.choices } : {}),
    }),
    responseProblem: (revision, response) => {
      if (response.kind !== "options") return "Choose from the listed options.";
      const known = new Set(revision.options.map((o) => o.id));
      if (!response.selectedOptionIds.every((id) => known.has(id))) {
        return "That option does not exist for this question.";
      }
      const distinct = new Set(response.selectedOptionIds).size;
      if (type === "mcq_single" && distinct !== 1) return "Choose exactly one option.";
      if (type === "mcq_multi" && distinct < 1) return "Choose at least one option.";
      return null;
    },
    playExtras: () => ({}),
  });
}

export const mcqSingle = mcq("mcq_single", "Multiple choice (one answer)", mcqSingleContent);
export const mcqMulti = mcq("mcq_multi", "Multiple choice (several answers)", mcqMultiContent);
