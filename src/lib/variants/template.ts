import { z } from "zod";
import { evaluate, EvaluationError } from "./expression";

/**
 * A question template: a prompt with `{name}` placeholders, the values each may take, and the
 * expression that computes the answer. The answer of an instance is always computed from its own
 * values; it is never copied from the question the template is attached to.
 */

const name = z.string().regex(/^[A-Za-z_]\w{0,19}$/, "letters, digits and _ only");

export const parameterSchema = z.union([
  z
    .object({ name, min: z.number().int(), max: z.number().int() })
    .strict()
    .refine((p) => p.min <= p.max && p.max - p.min <= 10_000, "pick a sensible range"),
  z
    .object({
      name,
      choices: z
        .array(z.union([z.number(), z.string().max(50)]))
        .min(2)
        .max(20),
    })
    .strict(),
]);

export const templateSpecSchema = z
  .object({
    prompt: z.string().trim().min(1).max(2000),
    parameters: z.array(parameterSchema).min(1).max(6),
    answer: z.string().trim().min(1).max(300),
    /** Expressions for plausible wrong answers. With two or more, instances are multiple choice. */
    distractors: z.array(z.string().trim().min(1).max(300)).max(5).default([]),
  })
  .superRefine((spec, ctx) => {
    const names = spec.parameters.map((p) => p.name);
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: "custom", path: ["parameters"], message: "names must be different" });
    }
    for (const used of placeholders(spec.prompt)) {
      if (!names.includes(used)) {
        ctx.addIssue({ code: "custom", path: ["prompt"], message: `{${used}} has no parameter` });
      }
    }
    for (const n of names) {
      if (!spec.prompt.includes(`{${n}}`)) {
        ctx.addIssue({
          code: "custom",
          path: ["parameters"],
          message: `${n} is not used in the prompt`,
        });
      }
    }
  });
export type TemplateSpec = z.infer<typeof templateSpecSchema>;

const placeholders = (prompt: string) =>
  [...prompt.matchAll(/\{([A-Za-z_]\w*)\}/g)].map((m) => m[1]!);

export type Instance = {
  params: Record<string, number | string>;
  prompt: string;
  answer: string;
  /** Empty when the instance asks for the output as text. */
  distractors: string[];
};

export type Generated = { ok: true; instance: Instance } | { ok: false; reason: string };

const ATTEMPTS = 60;

/** Whole-number-like values are written bare in the prompt; text is written quoted. */
const literal = (value: number | string) =>
  typeof value === "string" ? `"${value}"` : String(value);

function instantiate(spec: TemplateSpec, params: Record<string, number | string>): Generated {
  try {
    const answer = evaluate(spec.answer, params);
    if (answer.trim() === "") return { ok: false, reason: "the answer would be empty" };
    const distractors: string[] = [];
    for (const expression of spec.distractors) {
      let value: string;
      try {
        value = evaluate(expression, params);
      } catch (error) {
        // A wrong answer that cannot be computed for these values is just left out.
        if (error instanceof EvaluationError) continue;
        throw error;
      }
      if (value !== answer && value.trim() !== "" && !distractors.includes(value)) {
        distractors.push(value);
      }
    }
    if (spec.distractors.length >= 2 && distractors.length < 2) {
      return { ok: false, reason: "the wrong answers would not differ from the right one" };
    }
    const prompt = spec.prompt.replace(/\{([A-Za-z_]\w*)\}/g, (_, n: string) =>
      literal(params[n]!),
    );
    return {
      ok: true,
      instance: {
        params,
        prompt,
        answer,
        distractors: spec.distractors.length >= 2 ? distractors.slice(0, 3) : [],
      },
    };
  } catch (error) {
    if (error instanceof EvaluationError) return { ok: false, reason: error.message };
    throw error;
  }
}

export const paramsKey = (params: Record<string, number | string>) =>
  JSON.stringify(Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * Picks values and computes one instance that was not made before and does not repeat the parent
 * question. Says why when no valid instance can be found, instead of producing a doubtful one.
 */
export function generateInstance(
  spec: TemplateSpec,
  options: { random: () => number; used: ReadonlySet<string>; parentPrompt: string },
): Generated {
  let reason = "every set of values has already been used";
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  const pick = <T>(values: readonly T[]) => values[Math.floor(options.random() * values.length)]!;
  for (let i = 0; i < ATTEMPTS; i++) {
    const params = Object.fromEntries(
      spec.parameters.map((p) => [
        p.name,
        "choices" in p
          ? pick(p.choices)
          : p.min + Math.floor(options.random() * (p.max - p.min + 1)),
      ]),
    );
    if (options.used.has(paramsKey(params))) continue;
    const result = instantiate(spec, params);
    if (!result.ok) {
      reason = result.reason;
      continue;
    }
    if (squash(result.instance.prompt) === squash(options.parentPrompt)) {
      reason = "it would repeat the original question";
      continue;
    }
    return result;
  }
  return { ok: false, reason };
}
