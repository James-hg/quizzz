import type { TemplateSpec } from "@/lib/variants/template";

export type TemplateDraft = {
  prompt: string;
  /** One per line: `a = 10..40`, or `word = "cat", "horse"`. */
  parameters: string;
  answer: string;
  /** One wrong-answer rule per line. */
  distractors: string;
};

const RANGE = /^(-?\d+)\s*\.\.\s*(-?\d+)$/;
const CHOICE = /\s*(?:"([^"]*)"|'([^']*)'|(-?\d+(?:\.\d+)?))\s*(,|$)/y;

function parseChoices(source: string): (string | number)[] | null {
  const values: (string | number)[] = [];
  CHOICE.lastIndex = 0;
  while (CHOICE.lastIndex < source.length) {
    const match = CHOICE.exec(source);
    if (!match) return null;
    const [, double, single, number] = match;
    values.push(number !== undefined ? Number(number) : (double ?? single)!);
  }
  return values;
}

/** The parameter lines as data, or the first line that cannot be read. */
export function parseParameters(
  source: string,
): { ok: true; parameters: TemplateSpec["parameters"] } | { ok: false; line: string } {
  const parameters: TemplateSpec["parameters"] = [];
  for (const line of source.split("\n").map((l) => l.trim())) {
    if (!line) continue;
    const match = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(line);
    if (!match) return { ok: false, line };
    const [, name, value] = match as unknown as [string, string, string];
    const range = RANGE.exec(value);
    if (range) {
      parameters.push({ name, min: Number(range[1]), max: Number(range[2]) });
      continue;
    }
    const choices = parseChoices(value);
    if (!choices) return { ok: false, line };
    parameters.push({ name, choices });
  }
  return { ok: true, parameters };
}

export function toTemplateDraft(spec: TemplateSpec | null, prompt: string): TemplateDraft {
  if (!spec) return { prompt, parameters: "", answer: "", distractors: "" };
  return {
    prompt: spec.prompt,
    parameters: spec.parameters
      .map((p) =>
        "choices" in p
          ? `${p.name} = ${p.choices.map((c) => (typeof c === "string" ? `"${c}"` : c)).join(", ")}`
          : `${p.name} = ${p.min}..${p.max}`,
      )
      .join("\n"),
    answer: spec.answer,
    distractors: spec.distractors.join("\n"),
  };
}
