"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { CodeEditor } from "../code/CodeEditor";
import { ConfirmButton } from "../ConfirmButton";
import { Alert } from "../ui/Alert";
import { confirmDiscard, useUnsavedWarning } from "./useUnsavedWarning";

export type SolutionView = {
  id: string;
  methodLabel: string;
  current: boolean;
  steps: {
    instruction: string;
    code: string;
    explanation: string;
    alternatives: string[];
    dependsOn: number[];
    sourceSegmentIds: string[];
  }[];
};

type DraftStep = {
  instruction: string;
  code: string;
  explanation: string;
  alternatives: string;
  /** Whether this step can be done in any order with the one before it. */
  anyOrder: boolean;
  sourceSegmentIds: string[];
};
type Draft = { id: string | null; methodLabel: string; steps: DraftStep[] };

const emptyStep = (): DraftStep => ({
  instruction: "",
  code: "",
  explanation: "",
  alternatives: "",
  anyOrder: false,
  sourceSegmentIds: [],
});
const emptyDraft = (): Draft => ({ id: null, methodLabel: "", steps: [emptyStep(), emptyStep()] });

/** What each step needs: everything before it, or what the step before needs if order is free. */
export function dependenciesOf(anyOrder: readonly boolean[]): number[][] {
  const result: number[][] = [];
  anyOrder.forEach((free, i) => {
    if (i === 0) result.push([]);
    else if (free) result.push([...result[i - 1]!]);
    else result.push(Array.from({ length: i }, (_, k) => k));
  });
  return result;
}

const toDraft = (s: SolutionView): Draft => ({
  id: s.id,
  methodLabel: s.methodLabel,
  steps: s.steps.map((step, i) => ({
    instruction: step.instruction,
    code: step.code,
    explanation: step.explanation,
    // One alternative per block, separated by a line with only "or".
    alternatives: step.alternatives.join("\nor\n"),
    anyOrder: i > 0 && !step.dependsOn.includes(i - 1),
    sourceSegmentIds: step.sourceSegmentIds,
  })),
});

export function SolutionsEditor({
  questionId,
  language = null,
  solutions,
}: {
  questionId: string;
  /** The course language, for colours. */
  language?: string | null;
  solutions: SolutionView[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [opened, setOpened] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useUnsavedWarning(draft !== null && JSON.stringify(draft) !== opened);

  function open(next: Draft) {
    if (!confirmDiscard()) return;
    setDraft(next);
    setOpened(JSON.stringify(next));
  }

  /** `closes` says whether the open form is finished with once `run` has worked. */
  async function act(run: () => Promise<unknown>, closes = true) {
    setBusy(true);
    setError(null);
    try {
      await run();
      if (closes) setDraft(null);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function save(d: Draft) {
    const deps = dependenciesOf(d.steps.map((s) => s.anyOrder));
    const body = {
      methodLabel: d.methodLabel,
      steps: d.steps.map((s, i) => ({
        instruction: s.instruction,
        code: s.code,
        explanation: s.explanation,
        alternatives: s.alternatives
          .split(/^\s*or\s*$/m)
          .map((a) => a.replace(/^\n+|\s+$/g, ""))
          .filter((a) => a.trim()),
        dependsOn: deps[i],
        sourceSegmentIds: s.sourceSegmentIds,
      })),
    };
    void act(() =>
      d.id
        ? apiFetch(`/api/solutions/${d.id}`, { method: "PUT", body })
        : apiFetch(`/api/questions/${questionId}/solutions`, { method: "POST", body }),
    );
  }

  const setStep = (i: number, patch: Partial<DraftStep>) =>
    setDraft((d) =>
      d ? { ...d, steps: d.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) } : d,
    );

  return (
    <div className="stack">
      {error ? <Alert tone="error">{error}</Alert> : null}
      {solutions.length === 0 && !draft ? <p className="muted">No worked solution yet.</p> : null}
      {solutions.map((s) => (
        <section key={s.id} className="card stack-sm" aria-label={s.methodLabel}>
          <div className="row row-between">
            <h2>{s.methodLabel}</h2>
            <span className="row">
              <button type="button" className="btn btn-small" onClick={() => open(toDraft(s))}>
                Edit
              </button>
              <ConfirmButton
                label="Delete"
                disabled={busy}
                onConfirm={() =>
                  // Deleting another solution leaves the one being written open.
                  act(
                    () => apiFetch(`/api/solutions/${s.id}`, { method: "DELETE" }),
                    draft?.id === s.id,
                  )
                }
              />
            </span>
          </div>
          {!s.current ? (
            <Alert tone="warning">
              The question changed after this was written, so it is not used. Check it and save it
              again.
            </Alert>
          ) : null}
          <ol>
            {s.steps.map((step, i) => (
              <li key={i}>
                {step.instruction}
                <pre className="mono">{step.code}</pre>
              </li>
            ))}
          </ol>
        </section>
      ))}

      {draft ? (
        <form
          className="card stack-sm"
          aria-label="Solution"
          onSubmit={(e) => {
            e.preventDefault();
            save(draft);
          }}
        >
          <div className="field">
            <label htmlFor="method">Method (for example “loop” or “recursion”)</label>
            <input
              id="method"
              value={draft.methodLabel}
              maxLength={80}
              required
              onChange={(e) => setDraft({ ...draft, methodLabel: e.target.value })}
            />
          </div>
          {draft.steps.map((step, i) => (
            <fieldset key={i} className="stack-sm">
              <legend>Step {i + 1}</legend>
              <div className="field">
                <label htmlFor={`instruction-${i}`}>What this step does</label>
                <input
                  id={`instruction-${i}`}
                  value={step.instruction}
                  maxLength={500}
                  required
                  onChange={(e) => setStep(i, { instruction: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor={`code-${i}`}>Code</label>
                <CodeEditor
                  id={`code-${i}`}
                  language={language}
                  rows={3}
                  value={step.code}
                  required
                  onChange={(code) => setStep(i, { code })}
                />
              </div>
              <div className="field">
                <label htmlFor={`explanation-${i}`}>Why (optional)</label>
                <input
                  id={`explanation-${i}`}
                  value={step.explanation}
                  maxLength={1000}
                  onChange={(e) => setStep(i, { explanation: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor={`alternatives-${i}`}>
                  Other right ways to write it (optional; a line with only “or” between them)
                </label>
                <textarea
                  id={`alternatives-${i}`}
                  className="mono"
                  spellCheck={false}
                  value={step.alternatives}
                  onChange={(e) => setStep(i, { alternatives: e.target.value })}
                />
              </div>
              {i > 0 ? (
                <label className="row small">
                  <input
                    type="checkbox"
                    checked={step.anyOrder}
                    onChange={(e) => setStep(i, { anyOrder: e.target.checked })}
                  />
                  <span>Can be done before or after the step above</span>
                </label>
              ) : null}
              {draft.steps.length > 2 ? (
                <div>
                  <button
                    type="button"
                    className="btn btn-quiet btn-small"
                    onClick={() =>
                      setDraft({ ...draft, steps: draft.steps.filter((_, k) => k !== i) })
                    }
                  >
                    Remove step {i + 1}
                  </button>
                </div>
              ) : null}
            </fieldset>
          ))}
          <div className="row">
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setDraft({ ...draft, steps: [...draft.steps, emptyStep()] })}
            >
              Add step
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Save solution
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div>
          <button type="button" className="btn" onClick={() => open(emptyDraft())}>
            Add a solution
          </button>
        </div>
      )}
    </div>
  );
}
