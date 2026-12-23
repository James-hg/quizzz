"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { TemplateSpec } from "@/lib/variants/template";
import { ConfirmButton } from "../ConfirmButton";
import { Alert } from "../ui/Alert";
import { parseParameters, toTemplateDraft, type TemplateDraft } from "./template-draft";
import { useUnsavedWarning } from "./useUnsavedWarning";

type Saved = { example: { prompt: string; answer: string; distractors: string[] } };

export function TemplateEditor({
  questionId,
  prompt,
  template,
  variants,
}: {
  questionId: string;
  prompt: string;
  template: TemplateSpec | null;
  variants: { questionId: string; prompt: string }[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<TemplateDraft>(() => toTemplateDraft(template, prompt));
  const [saved, setSaved] = useState(Boolean(template));
  // What the server has, or what an empty form starts with.
  const [stored, setStored] = useState(() => JSON.stringify(draft));
  const [example, setExample] = useState<Saved["example"] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(3);
  useUnsavedWarning(JSON.stringify(draft) !== stored);

  const edit = (patch: Partial<TemplateDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setSaved(false);
    setExample(null);
  };

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await task();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      const parsed = parseParameters(draft.parameters);
      if (!parsed.ok) {
        setError(`This value line cannot be read: ${parsed.line}`);
        return;
      }
      const result = await apiFetch<Saved>(`/api/questions/${questionId}/template`, {
        method: "PUT",
        body: {
          prompt: draft.prompt,
          parameters: parsed.parameters,
          answer: draft.answer,
          distractors: draft.distractors
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean),
        },
      });
      setExample(result.example);
      setSaved(true);
      setStored(JSON.stringify(draft));
      setMessage("Template saved.");
    });

  const generate = () =>
    run(async () => {
      const result = await apiFetch<{ created: number; withheld: string | null }>(
        `/api/questions/${questionId}/variants`,
        { method: "POST", body: { count } },
      );
      const made = `${result.created} variant${result.created === 1 ? "" : "s"} added to the review queue.`;
      setMessage(result.withheld ? `${made} No more: ${result.withheld}.` : made);
      router.refresh();
    });

  const remove = () =>
    run(async () => {
      await apiFetch(`/api/questions/${questionId}/template`, { method: "DELETE" });
      const empty = toTemplateDraft(null, prompt);
      setDraft(empty);
      setStored(JSON.stringify(empty));
      setSaved(false);
      setExample(null);
      setMessage("Template removed. Variants already made are kept.");
    });

  return (
    <div className="stack">
      {error ? <Alert>{error}</Alert> : null}
      <p role="status">{message}</p>
      <label className="field">
        <span>Question, with {"{name}"} where a value goes</span>
        <textarea
          rows={3}
          value={draft.prompt}
          onChange={(e) => edit({ prompt: e.target.value })}
        />
      </label>
      <label className="field">
        <span>
          Values, one per line, e.g. a = 10..40 or word = &quot;cat&quot;, &quot;horse&quot;
        </span>
        <textarea
          rows={3}
          className="mono"
          value={draft.parameters}
          onChange={(e) => edit({ parameters: e.target.value })}
        />
      </label>
      <label className="field">
        <span>Answer rule, e.g. a // b</span>
        <input
          className="mono"
          value={draft.answer}
          onChange={(e) => edit({ answer: e.target.value })}
        />
      </label>
      <label className="field">
        <span>Wrong-answer rules, one per line (two or more make it multiple choice)</span>
        <textarea
          rows={3}
          className="mono"
          value={draft.distractors}
          onChange={(e) => edit({ distractors: e.target.value })}
        />
      </label>
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          Save template
        </button>
        {saved ? (
          <ConfirmButton label="Remove template" disabled={busy} onConfirm={remove} />
        ) : null}
      </div>
      {example ? (
        <section className="card stack" aria-label="Example variant">
          <p>{example.prompt}</p>
          <p>
            Computed answer: <code>{example.answer}</code>
          </p>
          {example.distractors.length ? (
            <p className="muted">Wrong answers: {example.distractors.join(", ")}</p>
          ) : null}
        </section>
      ) : null}
      {saved ? (
        <div className="row">
          <label className="field">
            <span>How many</span>
            <input
              type="number"
              min={1}
              max={10}
              value={count}
              onChange={(e) => setCount(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
            />
          </label>
          <button type="button" className="btn" disabled={busy} onClick={generate}>
            Make variants
          </button>
        </div>
      ) : null}
      {variants.length ? (
        <section className="stack" aria-label="Variants made">
          <h2>Made so far</h2>
          <ul className="list">
            {variants.map((v) => (
              <li key={v.questionId}>{v.prompt}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
