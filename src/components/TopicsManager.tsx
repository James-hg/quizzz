"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { JobView } from "@/lib/client/types";
import { AI_DECLINED_MESSAGE, useAiConsent } from "./AiConsent";
import { ConfirmButton } from "./ConfirmButton";
import { Alert } from "./ui/Alert";

export type TopicView = {
  id: string;
  name: string;
  description: string;
  methodTags: string[];
  origin: "manual" | "ai_proposed";
  approved: boolean;
  questionCount: number;
  suggestedQuestionCount: number;
};
export type ContrastView = {
  id: string;
  conceptAId: string;
  conceptBId: string;
  distinguishingClue: string;
  origin: "manual" | "ai_proposed";
  approved: boolean;
};
export type TaggedQuestion = {
  id: string;
  prompt: string;
  tags: { conceptId: string; approved: boolean }[];
};

type Props = {
  courseId: string;
  overview: { concepts: TopicView[]; contrasts: ContrastView[] };
  questions: TaggedQuestion[];
};

const isRunning = (job: JobView) => job.status === "queued" || job.status === "running";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const tagsFrom = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

/** Topics, contrasts and question tags for one course, with AI suggestions kept apart until accepted. */
export function TopicsManager({ courseId, overview, questions }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const base = `/api/courses/${courseId}`;
  const names = new Map(overview.concepts.map((c) => [c.id, c.name]));
  const accepted = overview.concepts.filter((c) => c.approved);
  const suggestedTopics = overview.concepts.filter((c) => !c.approved);
  const suggestedContrasts = overview.contrasts.filter((c) => !c.approved);
  const activeContrasts = overview.contrasts.filter((c) => c.approved);
  const pendingTags = overview.concepts.reduce(
    (n, c) => n + (c.approved ? c.suggestedQuestionCount : 0),
    0,
  );

  async function act(run: () => Promise<unknown>) {
    setError(null);
    try {
      await run();
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="stack">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Suggest
        courseId={courseId}
        questionCount={questions.length}
        onDone={() => router.refresh()}
      />

      {suggestedTopics.length + suggestedContrasts.length + pendingTags > 0 ? (
        <section className="card stack-sm" aria-labelledby="suggested-heading">
          <h2 id="suggested-heading">Suggested by the AI</h2>
          <p className="muted small">
            These are drafts. Edit a topic before you accept it. Accepting a topic also accepts the
            questions it was suggested for.
          </p>
          <ul className="list">
            {overview.concepts
              .filter((c) => !c.approved || c.suggestedQuestionCount > 0)
              .map((c) => (
                <TopicRow
                  key={c.id}
                  topic={c}
                  others={accepted.filter((o) => o.id !== c.id)}
                  onSave={(body) =>
                    act(() => apiFetch(`${base}/concepts/${c.id}`, { method: "PATCH", body }))
                  }
                  onMerge={(intoId) =>
                    act(() =>
                      apiFetch(`${base}/concepts/${c.id}/merge`, {
                        method: "POST",
                        body: { intoId },
                      }),
                    )
                  }
                  onDelete={() =>
                    act(() => apiFetch(`${base}/concepts/${c.id}`, { method: "DELETE" }))
                  }
                />
              ))}
            {suggestedContrasts.map((c) => (
              <ContrastRow
                key={c.id}
                contrast={c}
                names={names}
                onApprove={() =>
                  act(() =>
                    apiFetch(`${base}/contrasts/${c.id}`, {
                      method: "PATCH",
                      body: { approve: true },
                    }),
                  )
                }
                onSave={(distinguishingClue) =>
                  act(() =>
                    apiFetch(`${base}/contrasts/${c.id}`, {
                      method: "PATCH",
                      body: { distinguishingClue },
                    }),
                  )
                }
                onDelete={() =>
                  act(() => apiFetch(`${base}/contrasts/${c.id}`, { method: "DELETE" }))
                }
              />
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card stack-sm" aria-labelledby="topics-heading">
        <h2 id="topics-heading">Your topics</h2>
        {accepted.length === 0 ? (
          <p className="muted">No topics yet. Add one below, or ask the AI to suggest some.</p>
        ) : (
          <ul className="list">
            {accepted.map((c) => (
              <TopicRow
                key={c.id}
                topic={c}
                others={accepted.filter((o) => o.id !== c.id)}
                onSave={(body) =>
                  act(() => apiFetch(`${base}/concepts/${c.id}`, { method: "PATCH", body }))
                }
                onMerge={(intoId) =>
                  act(() =>
                    apiFetch(`${base}/concepts/${c.id}/merge`, {
                      method: "POST",
                      body: { intoId },
                    }),
                  )
                }
                onDelete={() =>
                  act(() => apiFetch(`${base}/concepts/${c.id}`, { method: "DELETE" }))
                }
              />
            ))}
          </ul>
        )}
        <AddTopic
          onAdd={(body) => act(() => apiFetch(`${base}/concepts`, { method: "POST", body }))}
        />
      </section>

      <section className="card stack-sm" aria-labelledby="contrasts-heading">
        <h2 id="contrasts-heading">Easily confused</h2>
        <p className="muted small">
          Pairs of topics students mix up, with the clue that tells them apart.
        </p>
        {activeContrasts.length > 0 ? (
          <ul className="list">
            {activeContrasts.map((c) => (
              <ContrastRow
                key={c.id}
                contrast={c}
                names={names}
                onSave={(distinguishingClue) =>
                  act(() =>
                    apiFetch(`${base}/contrasts/${c.id}`, {
                      method: "PATCH",
                      body: { distinguishingClue },
                    }),
                  )
                }
                onDelete={() =>
                  act(() => apiFetch(`${base}/contrasts/${c.id}`, { method: "DELETE" }))
                }
              />
            ))}
          </ul>
        ) : (
          <p className="muted">None yet.</p>
        )}
        {accepted.length >= 2 ? (
          <AddContrast
            topics={accepted}
            onAdd={(body) => act(() => apiFetch(`${base}/contrasts`, { method: "POST", body }))}
          />
        ) : (
          <p className="small muted">Add two topics to define a contrast.</p>
        )}
      </section>

      <section className="card stack-sm" aria-labelledby="tagging-heading">
        <h2 id="tagging-heading">Tag questions</h2>
        {questions.length === 0 ? (
          <p className="muted">This course has no questions yet.</p>
        ) : accepted.length === 0 ? (
          <p className="muted">Add a topic first, then tick it on the questions it covers.</p>
        ) : (
          <ul className="list">
            {questions.map((q) => (
              <QuestionTags
                key={q.id}
                question={q}
                topics={accepted}
                onChange={(ids) =>
                  act(() =>
                    apiFetch(`/api/questions/${q.id}/concepts`, {
                      method: "PUT",
                      body: { concepts: ids.map((conceptId) => ({ conceptId, role: "primary" })) },
                    }),
                  )
                }
              />
            ))}
          </ul>
        )}
      </section>
      <p className="small">
        <Link href={`/courses/${courseId}`}>Back to the course</Link>
      </p>
    </div>
  );
}

function Suggest({
  courseId,
  questionCount,
  onDone,
}: {
  courseId: string;
  questionCount: number;
  onDone: () => void;
}) {
  const { ensureConsent, explain, dialog } = useAiConsent();
  const [job, setJob] = useState<JobView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const jobId = job?.id;
  const running = job ? isRunning(job) : false;

  useEffect(() => {
    if (!jobId || !running) return;
    let active = true;
    (async () => {
      while (active) {
        try {
          const res = await apiFetch<{ job: JobView; advanced: boolean }>(
            `/api/jobs/${jobId}/advance`,
            { method: "POST" },
          );
          if (!active) return;
          setJob(res.job);
          if (!isRunning(res.job)) {
            if (res.job.status === "succeeded") onDone();
            return;
          }
          if (!res.advanced) await wait(1500);
        } catch (e) {
          if (!active) return;
          setError(explain(e));
          await wait(3000);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [jobId, running, explain, onDone]);

  async function start() {
    setError(null);
    setStarting(true);
    try {
      if (!(await ensureConsent())) {
        setError(AI_DECLINED_MESSAGE);
        return;
      }
      const res = await apiFetch<{ job: JobView }>("/api/ai/suggest-concepts", {
        method: "POST",
        body: { courseId },
      });
      setJob(res.job);
    } catch (e) {
      setError(explain(e));
    } finally {
      setStarting(false);
    }
  }

  return (
    <section className="card stack-sm" aria-labelledby="suggest-heading">
      <h2 id="suggest-heading">Suggest topics</h2>
      {dialog}
      <p className="muted small">
        The AI reads your question text and proposes topics, tags and easily-confused pairs. Nothing
        changes until you accept it.
      </p>
      {questionCount < 3 ? <p className="small">Add at least three questions first.</p> : null}
      {job && running ? (
        <div role="status" aria-live="polite" className="stack-sm">
          <progress className="job-progress" max={100} value={job.progress} aria-label="Progress">
            {job.progress}%
          </progress>
          <p className="small">{job.stepLabel}</p>
        </div>
      ) : (
        <div className="row">
          <button
            type="button"
            className="btn btn-small"
            disabled={starting || questionCount < 3}
            onClick={start}
          >
            {starting ? "Starting…" : "Suggest topics"}
          </button>
        </div>
      )}
      {job?.status === "succeeded" ? <Alert tone="success">{job.stepLabel}</Alert> : null}
      {job?.status === "failed" ? <Alert tone="error">{job.error}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </section>
  );
}

function TopicRow({
  topic,
  others,
  onSave,
  onMerge,
  onDelete,
}: {
  topic: TopicView;
  others: TopicView[];
  onSave: (body: Record<string, unknown>) => void;
  onMerge: (intoId: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(topic.name);
  const [description, setDescription] = useState(topic.description);
  const [tags, setTags] = useState(topic.methodTags.join(", "));
  const [mergeInto, setMergeInto] = useState("");
  const pending = !topic.approved || topic.suggestedQuestionCount > 0;
  const save = (approve: boolean) => {
    onSave({
      name,
      description,
      methodTags: tagsFrom(tags),
      ...(approve ? { approve: true } : {}),
    });
    setEditing(false);
  };

  return (
    <li className="stack-sm">
      <div className="row row-between">
        <span>
          <strong>{topic.name}</strong>
          {!topic.approved ? <span className="badge badge-warn">AI suggestion</span> : null}
          {topic.methodTags.map((t) => (
            <span key={t} className="badge">
              {t}
            </span>
          ))}
          <br />
          <span className="small muted">
            {topic.description ? `${topic.description} · ` : ""}
            {topic.questionCount} {topic.questionCount === 1 ? "question" : "questions"}
            {topic.suggestedQuestionCount > 0
              ? ` · ${topic.suggestedQuestionCount} more suggested`
              : ""}
          </span>
        </span>
        <span className="row">
          {pending ? (
            <button
              type="button"
              className="btn btn-small"
              onClick={() => onSave({ approve: true })}
            >
              Accept
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-quiet btn-small"
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "Close" : "Edit"}
          </button>
          <ConfirmButton
            label={topic.approved ? "Delete" : "Dismiss"}
            confirmLabel={topic.approved ? "Yes, delete" : "Yes, dismiss"}
            onConfirm={onDelete}
          />
        </span>
      </div>
      {editing ? (
        <div className="stack-sm">
          <div className="field">
            <label htmlFor={`name-${topic.id}`}>Name</label>
            <input
              id={`name-${topic.id}`}
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`desc-${topic.id}`}>Description</label>
            <input
              id={`desc-${topic.id}`}
              value={description}
              maxLength={500}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`tags-${topic.id}`}>Method tags (comma separated)</label>
            <input id={`tags-${topic.id}`} value={tags} onChange={(e) => setTags(e.target.value)} />
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-small"
              disabled={!name.trim()}
              onClick={() => save(false)}
            >
              Save
            </button>
            {!topic.approved ? (
              <button
                type="button"
                className="btn btn-small"
                disabled={!name.trim()}
                onClick={() => save(true)}
              >
                Save and accept
              </button>
            ) : null}
          </div>
          {others.length > 0 ? (
            <div className="row">
              <label htmlFor={`merge-${topic.id}`} className="small">
                Merge into
              </label>
              <select
                id={`merge-${topic.id}`}
                value={mergeInto}
                onChange={(e) => setMergeInto(e.target.value)}
              >
                <option value="">Choose a topic</option>
                {others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-small"
                disabled={!mergeInto}
                onClick={() => onMerge(mergeInto)}
              >
                Merge
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function AddTopic({ onAdd }: { onAdd: (body: Record<string, unknown>) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd({ name, description, methodTags: tagsFrom(tags) });
        setName("");
        setDescription("");
        setTags("");
      }}
    >
      <h3>Add a topic</h3>
      <div className="field">
        <label htmlFor="new-topic-name">Name</label>
        <input
          id="new-topic-name"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>
      <div className="field">
        <label htmlFor="new-topic-desc">Description (optional)</label>
        <input
          id="new-topic-desc"
          value={description}
          maxLength={500}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="new-topic-tags">Method tags (optional, comma separated)</label>
        <input id="new-topic-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
      </div>
      <button type="submit" className="btn btn-small" disabled={!name.trim()}>
        Add topic
      </button>
    </form>
  );
}

function ContrastRow({
  contrast,
  names,
  onApprove,
  onSave,
  onDelete,
}: {
  contrast: ContrastView;
  names: Map<string, string>;
  onApprove?: () => void;
  onSave: (clue: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [clue, setClue] = useState(contrast.distinguishingClue);
  return (
    <li className="stack-sm">
      <div className="row row-between">
        <span>
          <strong>
            {names.get(contrast.conceptAId) ?? "?"} vs {names.get(contrast.conceptBId) ?? "?"}
          </strong>
          {!contrast.approved ? <span className="badge badge-warn">AI suggestion</span> : null}
          <br />
          <span className="small muted">{contrast.distinguishingClue}</span>
        </span>
        <span className="row">
          {onApprove ? (
            <button type="button" className="btn btn-small" onClick={onApprove}>
              Accept
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-quiet btn-small"
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "Close" : "Edit clue"}
          </button>
          <ConfirmButton
            label={contrast.approved ? "Delete" : "Dismiss"}
            confirmLabel="Yes"
            onConfirm={onDelete}
          />
        </span>
      </div>
      {editing ? (
        <div className="stack-sm">
          <div className="field">
            <label htmlFor={`clue-${contrast.id}`}>How to tell them apart</label>
            <input
              id={`clue-${contrast.id}`}
              value={clue}
              maxLength={500}
              onChange={(e) => setClue(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-small"
            disabled={!clue.trim()}
            onClick={() => {
              onSave(clue);
              setEditing(false);
            }}
          >
            Save clue
          </button>
        </div>
      ) : null}
    </li>
  );
}

function AddContrast({
  topics,
  onAdd,
}: {
  topics: TopicView[];
  onAdd: (body: Record<string, unknown>) => void;
}) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [clue, setClue] = useState("");
  const ready = a && b && a !== b && clue.trim();
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onAdd({ conceptAId: a, conceptBId: b, distinguishingClue: clue });
        setClue("");
      }}
    >
      <h3>Add a pair students mix up</h3>
      <div className="row">
        <label htmlFor="contrast-a" className="small">
          First topic
        </label>
        <select id="contrast-a" value={a} onChange={(e) => setA(e.target.value)}>
          <option value="">Choose</option>
          {topics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <label htmlFor="contrast-b" className="small">
          Second topic
        </label>
        <select id="contrast-b" value={b} onChange={(e) => setB(e.target.value)}>
          <option value="">Choose</option>
          {topics
            .filter((t) => t.id !== a)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="contrast-clue">How to tell them apart (required)</label>
        <input
          id="contrast-clue"
          value={clue}
          maxLength={500}
          onChange={(e) => setClue(e.target.value)}
          required
        />
      </div>
      <button type="submit" className="btn btn-small" disabled={!ready}>
        Add pair
      </button>
    </form>
  );
}

function QuestionTags({
  question,
  topics,
  onChange,
}: {
  question: TaggedQuestion;
  topics: TopicView[];
  onChange: (conceptIds: string[]) => void;
}) {
  const current = question.tags.filter((t) => t.approved).map((t) => t.conceptId);
  const toggle = (id: string) =>
    onChange(current.includes(id) ? current.filter((c) => c !== id) : [...current, id]);
  return (
    <li>
      <fieldset className="stack-sm">
        <legend className="small">{question.prompt.slice(0, 140)}</legend>
        <div className="row">
          {topics.map((t) => (
            <label key={t.id} className="row small">
              <input
                type="checkbox"
                checked={current.includes(t.id)}
                onChange={() => toggle(t.id)}
              />
              <span>{t.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </li>
  );
}
