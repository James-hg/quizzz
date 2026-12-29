"use client";

import { useId, useState, type FormEvent } from "react";
import { checkLabel } from "@/lib/content-check-labels";
import { Alert } from "../ui/Alert";
import {
  TYPE_LABELS,
  changeType,
  nextOptionId,
  parseAlternatives,
  validateDraft,
  withoutBlank,
  type DraftErrors,
  type QuestionDraft,
} from "./draft";
import type { QuestionType } from "@/lib/client/types";
import { ImageField } from "./ImageField";
import { WrongAnswerNotes } from "./WrongAnswerNotes";
import { CodeEditor } from "../code/CodeEditor";
import { WriteCodeFields } from "./WriteCodeFields";
import { runExercise, runnerVersion } from "@/lib/runner";
import { NOTE_MAX_CHARS } from "@/lib/schemas/answer-notes";
import { isRunnableLanguage, type WriteCodeTest } from "@/lib/exercise-types/write-code";
import { writeCodeToInput } from "./write-code-draft";
import {
  imageChangeOf,
  imageProblem,
  initialImageValue,
  type ExistingImage,
  type ImageChange,
  type ImageValue,
} from "./image";
import { useUnsavedWarning } from "./useUnsavedWarning";

type Props = {
  initial: QuestionDraft;
  /** The course language, for colours in the code boxes. */
  language?: string | null;
  submitLabel: string;
  busy?: boolean;
  serverError?: string | null;
  onSubmit: (input: Record<string, unknown>, image: ImageChange) => void | Promise<void>;
  /** The question's saved image, if it has one. */
  initialImage?: ExistingImage | null;
  /** Largest image the server accepts, so a file that is too big is refused before uploading. */
  maxImageBytes?: number;
  onCancel?: () => void;
  /**
   * Show the "I have reviewed this" tick. Questions the owner wrote count as reviewed already, so
   * it only appears for AI-proposed and sample questions, which need an explicit approval.
   */
  showApprove?: boolean;
  /** Checks that failed when approving was refused (names from the server). */
  failedChecks?: string[] | null;
  /** Approving was refused because the answer differs from the imported one: ask why. */
  askKeyConflictReason?: boolean;
};

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p className="field-error" id={id}>
      {message}
    </p>
  ) : null;
}

/**
 * The line of a run's error output worth showing: a C compiler's first error, otherwise the last
 * line (which names a Python or JavaScript exception).
 */
function errorLine(stderr: string): string | undefined {
  const lines = stderr.trim().split("\n");
  return lines.find((l) => /:\d+:\d+: (fatal )?error:/.test(l)) ?? lines.at(-1);
}

export function QuestionForm({
  initial,
  language = null,
  submitLabel,
  busy,
  serverError,
  onSubmit,
  onCancel,
  showApprove = true,
  initialImage = null,
  maxImageBytes = 2 * 1024 * 1024,
  failedChecks = null,
  askKeyConflictReason = false,
}: Props) {
  const uid = useId();
  const [draft, setDraft] = useState(initial);
  // The parent passes a new object on every render; compare with the one the form opened with.
  const [opened] = useState(() => JSON.stringify(initial));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [image, setImage] = useState<ImageValue>(() => initialImageValue(initialImage));
  const [showImageErrors, setShowImageErrors] = useState(false);
  const [keyConflictReason, setKeyConflictReason] = useState("");
  const [checking, setChecking] = useState(false);
  const [failures, setFailures] = useState<{ name: string; detail: string }[]>([]);
  const set = (patch: Partial<QuestionDraft>) => setDraft((d) => ({ ...d, ...patch }));
  // Saving or cancelling closes the form, which ends the warning.
  useUnsavedWarning(
    JSON.stringify(draft) !== opened ||
      imageChangeOf(initialImage, image).type !== "keep" ||
      keyConflictReason.trim() !== "",
  );
  const isMcq = draft.type === "mcq_single" || draft.type === "mcq_multi";
  // Case only matters for typed answers, not for choosing options or ordering lines.
  const caseApplies =
    !isMcq && draft.type !== "parsons" && draft.type !== "bug_fix" && draft.type !== "write_code";
  const isBugFix = draft.type === "bug_fix";

  function toggleCorrect(id: string) {
    set({
      correctOptionIds:
        draft.type === "mcq_single"
          ? [id]
          : draft.correctOptionIds.includes(id)
            ? draft.correctOptionIds.filter((c) => c !== id)
            : [...draft.correctOptionIds, id],
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFailures([]);
    // For write-code the tests are checked first with a stand-in for the runner's answer, so every
    // other mistake is reported before the (slower) real run.
    const isWriteCode = draft.type === "write_code";
    const stand = isWriteCode
      ? {
          referenceCheck: {
            passedTestIds: draft.writeCode.tests.map((t) => t.id),
            runnerVersion: runnerVersion(draft.writeCode.language),
          },
        }
      : {};
    const result = validateDraft(draft, stand);
    const imageError = imageProblem(image);
    setShowImageErrors(true);
    if (!result.ok || imageError) {
      setErrors(result.ok ? {} : result.errors);
      return;
    }
    setErrors({});
    let input = result.input;
    if (isWriteCode && isRunnableLanguage(draft.writeCode.language)) {
      // The reference solution must pass every test in the same runner students use.
      const tests = writeCodeToInput(draft.writeCode).tests as WriteCodeTest[];
      setChecking(true);
      try {
        const verdicts = await runExercise(
          draft.writeCode.language,
          draft.writeCode.solution,
          tests,
        );
        const failed = verdicts.filter((v) => !v.passed);
        if (verdicts.length !== tests.length || failed.length > 0) {
          setFailures(
            failed.map((v) => ({
              name: v.test.name,
              detail:
                v.run.status === "ok"
                  ? `expected ${v.expected}, got ${v.got.trim() || "nothing"}`
                  : errorLine(v.run.stderr) || `it ${v.run.status}`,
            })),
          );
          setErrors({
            writeCode: `The reference solution does not pass ${failed.length === 1 ? "this test" : "these tests"}, so this cannot be saved yet.`,
          });
          return;
        }
        input = {
          ...input,
          referenceCheck: {
            passedTestIds: verdicts.map((v) => v.test.id),
            runnerVersion: runnerVersion(draft.writeCode.language),
          },
        };
      } finally {
        setChecking(false);
      }
    }
    const reason = keyConflictReason.trim();
    await onSubmit(
      {
        ...input,
        approve: draft.approve,
        ...(draft.approve && askKeyConflictReason && reason ? { keyConflictReason: reason } : {}),
      },
      imageChangeOf(initialImage, image),
    );
  }

  const errorList = [
    ...Object.values(errors),
    ...(showImageErrors && imageProblem(image) ? [imageProblem(image)!] : []),
  ];

  return (
    <form className="form-grid" onSubmit={submit} noValidate aria-label="Question form">
      {serverError ? <Alert tone="error">{serverError}</Alert> : null}
      {failedChecks && failedChecks.length > 0 ? (
        <Alert tone="error">
          <span>These checks failed, so it cannot be approved yet:</span>
          <ul aria-label="Failed checks">
            {failedChecks.map((name) => (
              <li key={name}>{checkLabel(name)}</li>
            ))}
          </ul>
          <span>Fix them, or untick the review box to save without approving.</span>
        </Alert>
      ) : null}
      {errorList.length > 0 ? (
        <Alert tone="error">
          Fix {errorList.length === 1 ? "this" : "these"} before saving: {errorList.join(" ")}
        </Alert>
      ) : null}

      <div className="field">
        <label htmlFor={`${uid}-type`}>Question type</label>
        <select
          id={`${uid}-type`}
          value={draft.type}
          onChange={(e) => setDraft((d) => changeType(d, e.target.value as QuestionType))}
        >
          {Object.entries(TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label htmlFor={`${uid}-prompt`}>Question</label>
        <textarea
          id={`${uid}-prompt`}
          value={draft.prompt}
          onChange={(e) => set({ prompt: e.target.value })}
          aria-invalid={errors.prompt ? true : undefined}
          aria-describedby={errors.prompt ? `${uid}-prompt-err` : undefined}
        />
        <FieldError id={`${uid}-prompt-err`} message={errors.prompt} />
      </div>

      <div className="field">
        <label htmlFor={`${uid}-code`}>{isBugFix ? "Buggy code" : "Code (optional)"}</label>
        <CodeEditor
          id={`${uid}-code`}
          language={language}
          value={draft.codeSnippet}
          onChange={(codeSnippet) => set({ codeSnippet })}
        />
      </div>

      <ImageField
        value={image}
        onChange={setImage}
        maxBytes={maxImageBytes}
        showErrors={showImageErrors}
      />

      {isMcq ? (
        <fieldset
          aria-describedby={
            errors.options || errors.correctOptionIds ? `${uid}-opt-err` : undefined
          }
        >
          <legend>
            Options (select the correct {draft.type === "mcq_single" ? "one" : "ones"})
          </legend>
          <div className="stack-sm">
            {draft.options.map((o, i) => (
              <div key={o.id} className="option-edit">
                <input
                  type={draft.type === "mcq_single" ? "radio" : "checkbox"}
                  name={`${uid}-correct`}
                  checked={draft.correctOptionIds.includes(o.id)}
                  onChange={() => toggleCorrect(o.id)}
                  aria-label={`Option ${i + 1} is correct`}
                />
                <input
                  type="text"
                  value={o.text}
                  aria-label={`Option ${i + 1} text`}
                  onChange={(e) =>
                    set({
                      options: draft.options.map((x) =>
                        x.id === o.id ? { ...x, text: e.target.value } : x,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className="btn btn-small btn-quiet"
                  disabled={draft.options.length <= 2}
                  aria-label={`Remove option ${i + 1}`}
                  onClick={() =>
                    set({
                      options: draft.options.filter((x) => x.id !== o.id),
                      correctOptionIds: draft.correctOptionIds.filter((id) => id !== o.id),
                      // Its note goes with it: the id may be given to a later option.
                      choiceNotes: Object.fromEntries(
                        Object.entries(draft.choiceNotes).filter(([id]) => id !== o.id),
                      ),
                    })
                  }
                >
                  Remove
                </button>
                {draft.correctOptionIds.includes(o.id) ? null : (
                  <textarea
                    className="option-note small"
                    rows={1}
                    maxLength={NOTE_MAX_CHARS}
                    value={draft.choiceNotes[o.id] ?? ""}
                    aria-label={`Note for option ${i + 1}`}
                    placeholder="Note for a student who picks this (optional)"
                    onChange={(e) =>
                      set({ choiceNotes: { ...draft.choiceNotes, [o.id]: e.target.value } })
                    }
                  />
                )}
              </div>
            ))}
          </div>
          <div style={{ marginTop: "0.5rem" }}>
            <button
              type="button"
              className="btn btn-small"
              disabled={draft.options.length >= 10}
              onClick={() =>
                set({ options: [...draft.options, { id: nextOptionId(draft.options), text: "" }] })
              }
            >
              Add option
            </button>
          </div>
          <div id={`${uid}-opt-err`}>
            <FieldError id={`${uid}-opt-e1`} message={errors.options} />
            <FieldError id={`${uid}-opt-e2`} message={errors.correctOptionIds} />
          </div>
        </fieldset>
      ) : null}

      {draft.type === "short_answer" || draft.type === "output_prediction" ? (
        <fieldset aria-describedby={errors.accepted ? `${uid}-acc-err` : undefined}>
          <legend>
            {draft.type === "output_prediction" ? "Accepted output" : "Accepted answers"}
          </legend>
          <div className="stack-sm">
            {draft.accepted.map((a, i) => (
              <div key={i} className="row">
                <textarea
                  style={{
                    minHeight: draft.type === "output_prediction" ? "4rem" : "2.5rem",
                    flex: 1,
                  }}
                  className={draft.type === "output_prediction" ? "mono" : undefined}
                  value={a}
                  aria-label={`Accepted answer ${i + 1}`}
                  onChange={(e) =>
                    set({ accepted: draft.accepted.map((x, j) => (j === i ? e.target.value : x)) })
                  }
                />
                <button
                  type="button"
                  className="btn btn-small btn-quiet"
                  disabled={draft.accepted.length <= 1}
                  aria-label={`Remove accepted answer ${i + 1}`}
                  onClick={() => set({ accepted: draft.accepted.filter((_, j) => j !== i) })}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
          <div style={{ marginTop: "0.5rem" }}>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => set({ accepted: [...draft.accepted, ""] })}
            >
              Add another accepted answer
            </button>
          </div>
          <FieldError id={`${uid}-acc-err`} message={errors.accepted} />
        </fieldset>
      ) : null}

      {draft.type === "parsons" ? (
        <fieldset aria-describedby={errors.parsons ? `${uid}-parsons-err` : undefined}>
          <legend>Lines</legend>
          <div className="field">
            <label htmlFor={`${uid}-parsons-solution`}>Solution, in order</label>
            <CodeEditor
              id={`${uid}-parsons-solution`}
              language={language}
              rows={5}
              value={draft.parsons.solution}
              invalid={Boolean(errors.parsons)}
              onChange={(solution) => set({ parsons: { ...draft.parsons, solution } })}
            />
            <p className="hint">
              One line of code per line. Indentation is kept and becomes the indent level. Students
              see the lines shuffled.
            </p>
          </div>
          <div className="field">
            <label htmlFor={`${uid}-parsons-distractors`}>Distractor lines (optional)</label>
            <textarea
              id={`${uid}-parsons-distractors`}
              className="mono"
              spellCheck={false}
              value={draft.parsons.distractors}
              onChange={(e) => set({ parsons: { ...draft.parsons, distractors: e.target.value } })}
            />
            <p className="hint">Lines that do not belong in the solution, one per line.</p>
          </div>
          <div className="field">
            <label htmlFor={`${uid}-parsons-alternatives`}>Other valid orders (optional)</label>
            <textarea
              id={`${uid}-parsons-alternatives`}
              spellCheck={false}
              value={draft.parsons.alternatives}
              onChange={(e) => set({ parsons: { ...draft.parsons, alternatives: e.target.value } })}
            />
            <p className="hint">
              One order per line, as solution line numbers, for example <code>2, 1, 3, 4</code>.
            </p>
          </div>
          <label className="row">
            <input
              type="checkbox"
              checked={draft.parsons.indentMatters}
              onChange={(e) =>
                set({ parsons: { ...draft.parsons, indentMatters: e.target.checked } })
              }
            />
            Indentation counts (needed for Python)
          </label>
          <FieldError id={`${uid}-parsons-err`} message={errors.parsons} />
        </fieldset>
      ) : null}

      {isBugFix ? (
        <fieldset aria-describedby={errors.bugFix ? `${uid}-bugfix-err` : undefined}>
          <legend>The bug and its fix</legend>
          <div className="field">
            <label htmlFor={`${uid}-bug-lines`}>Wrong line number(s)</label>
            <input
              id={`${uid}-bug-lines`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={draft.bugFix.bugLines}
              aria-invalid={errors.bugFix ? true : undefined}
              onChange={(e) => set({ bugFix: { ...draft.bugFix, bugLines: e.target.value } })}
            />
            <p className="hint">Counting from 1 in the buggy code, for example 3 or 3, 5.</p>
          </div>
          {draft.bugFix.fixes.map((fix, i) => (
            <div className="field" key={i}>
              <label htmlFor={`${uid}-fix-${i}`}>
                {i === 0 ? "Fixed code" : `Another accepted fix (${i + 1})`}
              </label>
              <CodeEditor
                id={`${uid}-fix-${i}`}
                language={language}
                value={fix}
                onChange={(code) =>
                  set({
                    bugFix: {
                      ...draft.bugFix,
                      fixes: draft.bugFix.fixes.map((f, j) => (j === i ? code : f)),
                    },
                  })
                }
              />
            </div>
          ))}
          <p className="hint">
            A student&apos;s fix that matches none of these is marked &quot;uncertain&quot; for you
            to review, never wrong.
          </p>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => set({ bugFix: { ...draft.bugFix, fixes: [...draft.bugFix.fixes, ""] } })}
          >
            Add another accepted fix
          </button>
          <label className="row">
            <input
              type="checkbox"
              checked={draft.bugFix.askForLine}
              onChange={(e) => set({ bugFix: { ...draft.bugFix, askForLine: e.target.checked } })}
            />
            Ask students to pick the wrong line first
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={draft.bugFix.ignoreIndentation}
              onChange={(e) =>
                set({ bugFix: { ...draft.bugFix, ignoreIndentation: e.target.checked } })
              }
            />
            Ignore indentation when comparing fixes (not for Python)
          </label>
          <FieldError id={`${uid}-bugfix-err`} message={errors.bugFix} />
        </fieldset>
      ) : null}

      {draft.type === "write_code" ? (
        <WriteCodeFields
          value={draft.writeCode}
          onChange={(writeCode) => set({ writeCode })}
          error={errors.writeCode}
          failures={failures}
        />
      ) : null}

      {draft.type === "fill_blank" ? (
        <fieldset aria-describedby={errors.blanks ? `${uid}-blank-err` : undefined}>
          <legend>Blanks</legend>
          <p className="hint">Write the accepted answers for each blank, separated by |</p>
          <div className="stack-sm">
            {draft.blanks.map((alts, i) => (
              <div key={i} className="row">
                <input
                  type="text"
                  style={{ flex: 1 }}
                  defaultValue={alts.join(" | ")}
                  aria-label={`Blank ${i + 1} accepted answers`}
                  onChange={(e) =>
                    set({
                      blanks: draft.blanks.map((x, j) =>
                        j === i ? parseAlternatives(e.target.value) : x,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className="btn btn-small btn-quiet"
                  disabled={draft.blanks.length <= 1}
                  aria-label={`Remove blank ${i + 1}`}
                  onClick={() =>
                    set({
                      blanks: draft.blanks.filter((_, j) => j !== i),
                      wrongAnswers: withoutBlank(draft.wrongAnswers, i),
                    })
                  }
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
          <div style={{ marginTop: "0.5rem" }}>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => set({ blanks: [...draft.blanks, []] })}
            >
              Add blank
            </button>
          </div>
          <FieldError id={`${uid}-blank-err`} message={errors.blanks} />
        </fieldset>
      ) : null}

      {draft.type === "short_answer" ||
      draft.type === "output_prediction" ||
      draft.type === "fill_blank" ? (
        <WrongAnswerNotes
          rows={draft.wrongAnswers}
          blanks={draft.type === "fill_blank" ? draft.blanks.length : 0}
          multiline={draft.type === "output_prediction"}
          onChange={(wrongAnswers) => set({ wrongAnswers })}
          error={errors.wrongAnswers}
        />
      ) : null}

      {caseApplies ? (
        <label className="row">
          <input
            type="checkbox"
            checked={draft.caseSensitive}
            onChange={(e) => set({ caseSensitive: e.target.checked })}
          />
          Case sensitive
        </label>
      ) : null}
      {draft.type === "short_answer" || draft.type === "fill_blank" ? (
        <label className="row">
          <input
            type="checkbox"
            checked={draft.nearMiss}
            onChange={(e) => set({ nearMiss: e.target.checked })}
          />
          Send close answers to me for review instead of marking them wrong (for example{" "}
          <code>len()</code> for <code>len</code>, or one typo)
        </label>
      ) : null}
      {draft.type === "output_prediction" ? (
        <label className="row">
          <input
            type="checkbox"
            checked={draft.exactWhitespace}
            onChange={(e) => set({ exactWhitespace: e.target.checked })}
          />
          Exact whitespace (trailing spaces and blank lines must match)
        </label>
      ) : null}

      <div className="field">
        <label htmlFor={`${uid}-expl`}>Explanation (shown after answering)</label>
        <textarea
          id={`${uid}-expl`}
          value={draft.explanation}
          onChange={(e) => set({ explanation: e.target.value })}
        />
      </div>

      {showApprove ? (
        <div className="field">
          <label className="row">
            <input
              type="checkbox"
              checked={draft.approve}
              onChange={(e) => set({ approve: e.target.checked })}
            />
            I have reviewed this question and its answer
          </label>
          <p className="hint">
            This question did not come from you, so it stays out of practice until you tick this.
            Approving runs the same checks as the review queue.
          </p>
          {askKeyConflictReason && draft.approve ? (
            <div className="field">
              <label htmlFor={`${uid}-reason`}>
                The answer differs from the imported one. Why are you keeping it?
              </label>
              <textarea
                id={`${uid}-reason`}
                value={keyConflictReason}
                maxLength={500}
                required
                onChange={(e) => setKeyConflictReason(e.target.value)}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy || checking}>
          {checking ? "Running the tests…" : busy ? "Saving…" : submitLabel}
        </button>
        {onCancel ? (
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
