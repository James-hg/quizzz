import { z } from "zod";
import { isRunnable } from "@/lib/runner/types";
import { baseContent, commonColumns, commonInput, defineExerciseType } from "./shared";

/**
 * Write code that passes tests. The tests are public (the student sees them and runs them in the
 * browser); the reference solution is the server-only answer key. The browser runs the code, so
 * the result is self-reported: stored as practice evidence, checked by "self", never scored.
 */

/** Languages the in-browser runner can run (see docs/code-runner.md). */
export const isRunnableLanguage = (language: unknown): boolean => isRunnable(String(language));

const LANGUAGES = ["python", "java", "c", "cpp", "javascript"] as const;
const COMPARE = ["exact", "trimmed", "float"] as const;
export type WriteCodeCompare = (typeof COMPARE)[number];

const testBase = {
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1, "name each test").max(80),
  compare: z.enum(COMPARE).optional(),
};

/** Run the program with some input and compare what it prints. */
const ioTest = z.object({
  ...testBase,
  kind: z.literal("io"),
  stdin: z.string().max(5_000).optional(),
  expected: z.string().max(5_000),
});

/** Call a function with JSON arguments and compare what it returns. */
const callTest = z.object({
  ...testBase,
  kind: z.literal("call"),
  functionName: z
    .string()
    .regex(/^[A-Za-z_$][\w$]*$/, "that is not a function name")
    .max(60),
  args: z.array(z.json()).max(10),
  expected: z.json(),
});

export const writeCodeTest = z.discriminatedUnion("kind", [ioTest, callTest]);
export type WriteCodeTest = z.infer<typeof writeCodeTest>;

/** What the browser reports after running the reference solution against every test. */
export const referenceCheck = z.object({
  passedTestIds: z.array(z.string()).max(30),
  runnerVersion: z.string().min(1).max(40),
  /**
   * When the check ran. Left out by the editor after a fresh run (the server stamps the time);
   * carried through unchanged when an existing exercise is re-saved without being re-run.
   */
  checkedAt: z.iso.datetime().optional(),
});

export const writeCodeContent = z
  .object({
    type: z.literal("write_code"),
    ...baseContent,
    language: z.enum(LANGUAGES),
    starterCode: z.string().max(20_000).optional(),
    /** The author's solution. Never sent to a student before they have answered. */
    solution: z.string().trim().min(1, "write the reference solution").max(20_000),
    tests: z.array(writeCodeTest).min(1, "add at least one test").max(20),
    /** Proof that the solution passes every test in the runner (see the editor). */
    referenceCheck: referenceCheck.optional(),
  })
  .superRefine((value, ctx) => {
    const ids = value.tests.map((t) => t.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", path: ["tests"], message: "two tests share an id" });
    }
    if (value.language === "c" && value.tests.some((t) => t.kind === "call")) {
      ctx.addIssue({
        code: "custom",
        path: ["tests"],
        message: "C is tested by what the program prints: use input and output tests",
      });
    }
    // A runnable exercise is only saved once its solution has passed every test in the runner,
    // so a student never meets an exercise whose own tests cannot be passed.
    if (isRunnableLanguage(value.language)) {
      const passed = new Set(value.referenceCheck?.passedTestIds ?? []);
      if (!value.referenceCheck || !ids.every((id) => passed.has(id))) {
        ctx.addIssue({
          code: "custom",
          path: ["referenceCheck"],
          message: "run the reference solution against every test first",
        });
      }
    }
  });

/** The `exercise` column: everything play may show before answering, plus the check record. */
export const writeCodeExercise = z.object({
  language: z.enum(LANGUAGES),
  starterCode: z.string(),
  tests: z.array(writeCodeTest),
  /** When and with which runner the reference solution last passed every test. Null if unchecked. */
  referenceChecked: z.object({ at: z.string(), runnerVersion: z.string() }).nullable(),
});
export type WriteCodeExercise = z.infer<typeof writeCodeExercise>;

/** JSON with object keys sorted, so a value read back from `jsonb` compares equal. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/** What a reference check vouches for, normalised the way a save would store it. */
function checkedCode(content: Record<string, unknown>): string {
  const parsed = z
    .object({
      language: writeCodeContent.shape.language,
      solution: writeCodeContent.shape.solution,
      tests: writeCodeContent.shape.tests,
    })
    .safeParse(content);
  return stableJson(parsed.success ? parsed.data : content);
}

export const writeCode = defineExerciseType({
  type: "write_code",
  label: "Write code",
  responseKind: "code_run",
  answerKeyKind: "reference",
  usesOptions: false,
  // The assistant would have to write tests and a solution; it does not do that (WP-C8).
  aiRewrite: false,
  contentSchema: writeCodeContent,
  exerciseSchema: writeCodeExercise,
  toRevision: (content) => ({
    ...commonColumns(content),
    options: [],
    answerKey: { kind: "reference", solution: content.solution },
    exercise: {
      language: content.language,
      starterCode: content.starterCode ?? "",
      tests: content.tests,
      referenceChecked: content.referenceCheck
        ? {
            at: content.referenceCheck.checkedAt ?? new Date().toISOString(),
            runnerVersion: content.referenceCheck.runnerVersion,
          }
        : null,
    } satisfies WriteCodeExercise,
  }),
  toContentInput: (revision) => {
    const key = revision.answerKey;
    const exercise = writeCodeExercise.safeParse(revision.exercise);
    if (key.kind !== "reference" || !exercise.success) {
      return { ...commonInput(revision), language: "python", solution: "", tests: [] };
    }
    const { language, starterCode, tests, referenceChecked } = exercise.data;
    return {
      ...commonInput(revision),
      language,
      starterCode,
      solution: key.solution,
      tests,
      // An unchanged exercise keeps its earlier check; the editor runs it again after any edit.
      ...(referenceChecked
        ? {
            referenceCheck: {
              passedTestIds: tests.map((t) => t.id),
              runnerVersion: referenceChecked.runnerVersion,
              checkedAt: referenceChecked.at,
            },
          }
        : {}),
    };
  },
  // An earlier check stands only while the solution, the tests and the language are the same ones
  // it ran. After a change it is dropped, including when the client sends that old check back, so
  // the new code has to bring its own.
  mergeEdit: (current, edit) => {
    const next = { ...current, ...edit };
    if (checkedCode(next) === checkedCode(current)) return next;
    const sent = edit.referenceCheck as { checkedAt?: unknown } | undefined;
    const old = current.referenceCheck as { checkedAt?: unknown } | undefined;
    if (!sent || (sent.checkedAt !== undefined && sent.checkedAt === old?.checkedAt)) {
      delete next.referenceCheck;
    }
    return next;
  },
  responseProblem: (revision, response) => {
    if (response.kind !== "code_run") return "This question takes code you have run.";
    const exercise = writeCodeExercise.safeParse(revision.exercise);
    if (!exercise.success) return "This exercise is damaged.";
    if (!isRunnableLanguage(exercise.data.language)) {
      return "Running code is not available for this language yet.";
    }
    if (response.code.trim() === "") return "Write your code first.";
    const expected = exercise.data.tests.map((t) => t.id).sort();
    const reported = response.results.map((r) => r.testId).sort();
    if (expected.length !== reported.length || expected.some((id, i) => id !== reported[i])) {
      return "Run every test before submitting.";
    }
    return null;
  },
  playExtras: (revision) => {
    const exercise = writeCodeExercise.safeParse(revision.exercise);
    if (!exercise.success) return {};
    const { language, starterCode, tests } = exercise.data;
    return {
      writeCode: { language, starterCode, tests, runnable: isRunnableLanguage(language) },
    };
  },
});
