"use client";

import { responseKindOf } from "@/lib/exercise-types";
import { CodeBlock } from "../code/CodeBlock";
import { countBlankMarkers, numberBlanks } from "@/lib/code";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState } from "react";
import { ApiClientError, apiFetch, errorMessage } from "@/lib/client/api";
import type {
  PlayQuestion,
  AiStatus,
  AnswerResult,
  CorrectAnswer,
  PlaySession,
  SessionSummary,
  TopicOption,
} from "@/lib/client/types";
import { Alert } from "../ui/Alert";
import { ConfirmButton } from "../ConfirmButton";
import { StartPracticeButton } from "../StartPracticeButton";
import { ExplainMistake } from "./ExplainMistake";
import { HelpPanel } from "./HelpPanel";
import { AuthorNotes } from "./AuthorNotes";
import { MistakeNote } from "./MistakeNote";
import { ReportButton } from "./ReportButton";
import { WalkThroughButton } from "../learn/WalkThroughButton";
import { BugFixInput } from "./BugFixInput";
import { clearDraft, draftKey, readDraft, saveDraft } from "./code-draft";
import { WriteCodeInput } from "./WriteCodeInput";
import { ParsonsInput } from "./ParsonsInput";
import { orderedLines, ResultsReview } from "./review";
import { SessionResults } from "./SessionResults";
import { currentResponse, initialState, playReducer } from "./state";

type Props = { initial: PlaySession; setTitle: string };

function formatClock(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Counts up from the server's elapsed time; remounted (via key) whenever the server value changes. */
function Clock({ seconds, running }: { seconds: number; running: boolean }) {
  const [extra, setExtra] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setExtra((e) => e + 1), 1000);
    return () => clearInterval(id);
  }, [running]);
  return (
    <span className="badge" role="timer" aria-label="Time spent">
      {formatClock(seconds + extra)}
    </span>
  );
}

const MODE_LABEL: Record<string, string> = {
  end: "Results at the end",
  requeue: "Wrong answers retried once",
};

const MODE_TITLE: Record<string, string> = {
  exam: "Exam practice",
  mixed: "Mixed practice",
  learn: "Focused practice",
};

/** Mixed practice, after answering: which method it was and what tells the two apart. */
function ContrastNote({ contrast }: { contrast: NonNullable<AnswerResult["contrast"]> }) {
  const name = (id: string | null) =>
    contrast.topics.find((t) => t.conceptId === id)?.name ?? "another topic";
  return (
    <div className="hint stack-sm">
      <p>
        {contrast.methodCorrect === null
          ? `This one was about ${name(contrast.conceptId)}.`
          : contrast.methodCorrect
            ? `✓ You picked the right approach: ${name(contrast.conceptId)}.`
            : `✗ You picked ${name(contrast.chosenConceptId)}. This one was about ${name(contrast.conceptId)}.`}
      </p>
      <p className="small">
        <strong>How to tell them apart:</strong> {contrast.clue}
      </p>
    </div>
  );
}

/** Leaves a mixed session for practice on a single topic. Answers already given are kept. */
function SwitchToFocused({
  topics,
  disabled,
  onPick,
}: {
  topics: TopicOption[];
  disabled: boolean;
  onPick: (topicId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="stack-sm">
      <div>
        <button
          type="button"
          className="btn btn-quiet btn-small"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          Switch to focused practice
        </button>
      </div>
      {open ? (
        <div className="stack-sm">
          <p className="small muted">
            Too much at once? This ends the mixed session and practises one topic on its own.
          </p>
          <div className="row">
            {topics.map((t) => (
              <button
                key={t.conceptId}
                type="button"
                className="btn btn-small"
                disabled={disabled}
                onClick={() => onPick(t.conceptId)}
              >
                {t.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Outcome({ result }: { result: AnswerResult }) {
  const text =
    result.outcome === "correct"
      ? "Correct"
      : result.outcome === "incorrect"
        ? "Not quite"
        : "This answer can’t be checked automatically";
  return (
    <strong>
      {result.outcome === "correct" ? "✓ " : result.outcome === "incorrect" ? "✗ " : "? "}
      {text}
    </strong>
  );
}

function CorrectAnswerView({
  answer,
  question,
  language,
}: {
  answer: CorrectAnswer;
  question: PlayQuestion | null;
  language: string | null;
}) {
  if (answer.kind === "reference") {
    return (
      <div>
        <p>
          <strong>A reference solution:</strong>
        </p>
        <CodeBlock code={answer.solution} language={language} />
      </div>
    );
  }
  if (answer.kind === "code_fix") {
    return (
      <div>
        <p>
          <strong>
            The bug is on line{answer.bugLines.length === 1 ? "" : "s"} {answer.bugLines.join(", ")}
            . A fix:
          </strong>
        </p>
        <CodeBlock code={answer.fixes[0] ?? ""} language={language} />
      </div>
    );
  }
  if (answer.kind === "order") {
    return (
      <div className="small">
        <strong>A correct order:</strong>
        {question ? <CodeBlock code={orderedLines(question, answer)} language={language} /> : null}
      </div>
    );
  }
  if (answer.kind === "unresolved") {
    return <p className="small">No correct answer has been set for this question yet.</p>;
  }
  if (answer.kind === "text") {
    return (
      <p className="small">
        <strong>Accepted answer{answer.accepted.length > 1 ? "s" : ""}:</strong>{" "}
        <span className="mono" style={{ whiteSpace: "pre-wrap" }}>
          {answer.accepted.join("  ·  ")}
        </span>
      </p>
    );
  }
  if (answer.kind === "blanks") {
    return (
      <ol className="small">
        {answer.blanks.map((alts, i) => (
          <li key={i}>{alts.join(" or ")}</li>
        ))}
      </ol>
    );
  }
  return null;
}

/** What the server let through after an answer: everything, only the verdict, or nothing. */
function FeedbackBody({
  result,
  question,
  language,
}: {
  result: AnswerResult;
  question: PlayQuestion | null;
  language: string | null;
}) {
  if (result.disclosure === "none") {
    return (
      <>
        <p>
          <strong>Answer saved</strong>
        </p>
        <p className="small">You will see how you did when you finish the session.</p>
      </>
    );
  }
  return (
    <>
      <p>
        <Outcome result={result} />
      </p>
      {result.contrast ? <ContrastNote contrast={result.contrast} /> : null}
      {result.checkedBy === "self" ? (
        <p className="small muted">
          Checked by running your code in this browser. This is practice and is not scored.
        </p>
      ) : null}
      {result.mistake ? <MistakeNote mistake={result.mistake} question={question} /> : null}
      <AuthorNotes notes={result.notes} question={question} />
      {result.disclosure === "verdict" ? (
        <p className="small">
          You will see this question again at the end. The correct answer is shown after you try it
          again.
        </p>
      ) : (
        <>
          {result.correctAnswer ? (
            <CorrectAnswerView
              answer={result.correctAnswer}
              question={question}
              language={language}
            />
          ) : null}
          {result.explanation ? <p className="small">{result.explanation}</p> : null}
        </>
      )}
    </>
  );
}

export function PlayScreen({ initial, setTitle }: Props) {
  const router = useRouter();
  const [state, dispatch] = useReducer(playReducer, initial, initialState);
  const { session, phase } = state;
  const question = session.current;
  // Fill-in questions number their ___ markers so they line up with "Blank 1", "Blank 2", ...
  const blanksQuestion = question ? responseKindOf(question.type) === "blanks" : false;
  const feedbackRef = useRef<HTMLDivElement>(null);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  // Exam practice and "results at the end" sessions give no help, so the panel is not offered.
  const helpAllowed = session.mode !== "exam" && session.revealMode !== "end";

  useEffect(() => {
    if (phase === "feedback") feedbackRef.current?.focus();
  }, [phase]);

  // "Next" removes itself, which would leave keyboard and screen-reader users at the top of the
  // page: move them to the new question instead. Not on first load.
  const questionRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef<string | null>(null);
  const shown = question ? `${question.questionId}:${question.pass ?? 1}` : null;
  useEffect(() => {
    if (!shown) return;
    if (shownRef.current && shownRef.current !== shown) questionRef.current?.focus();
    shownRef.current = shown;
  }, [shown]);

  // Code being written survives a reload, and a pause (which loads the question afresh).
  const codeKey = question ? draftKey(session.id, question.questionId, question.pass ?? 1) : null;
  useEffect(() => {
    const kept = codeKey ? readDraft(codeKey) : null;
    if (kept !== null) dispatch({ type: "restore_code", code: kept });
  }, [codeKey, session]);

  function editCode(type: "write_code" | "fix_code", code: string, original: string) {
    if (codeKey) saveDraft(codeKey, code, original);
    dispatch({ type, code });
  }

  // Whether AI help can be used right now. Practice never depends on it, so a failure is silent.
  useEffect(() => {
    if (!helpAllowed) return;
    let cancelled = false;
    apiFetch<AiStatus>("/api/ai/status")
      .then((status) => {
        if (!cancelled) setAiStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [helpAllowed]);

  async function submit() {
    const response = currentResponse(state);
    if (!question || !response) return;
    // One key per question: a retry after a failed request reuses it, so it can never double-submit.
    const key = state.idempotencyKey ?? crypto.randomUUID();
    dispatch({ type: "submit_start", key });
    try {
      const { result, progress, requeued } = await apiFetch<{
        result: AnswerResult;
        progress: { answered: number; total: number };
        requeued: boolean;
      }>(`/api/sessions/${session.id}/answers`, {
        body: {
          questionId: question.questionId,
          response,
          idempotencyKey: key,
          pass: question.pass ?? 1,
          ...(state.method ? { methodChoice: state.method } : {}),
        },
      });
      if (codeKey) clearDraft(codeKey);
      dispatch({ type: "submit_ok", result, progress, requeued });
    } catch (e) {
      dispatch({ type: "submit_fail", error: errorMessage(e) });
      // The question was already answered (e.g. in another tab): show the current server state.
      if (e instanceof ApiClientError && e.code === "already_answered") void refresh();
    }
  }

  async function refresh() {
    dispatch({ type: "busy" });
    try {
      const { session: next } = await apiFetch<{ session: PlaySession }>(
        `/api/sessions/${session.id}`,
      );
      dispatch({ type: "session", session: next });
    } catch (e) {
      dispatch({ type: "fail", error: errorMessage(e) });
    }
  }

  async function patch(action: "pause" | "resume") {
    dispatch({ type: "busy" });
    try {
      const { session: next } = await apiFetch<{ session: PlaySession }>(
        `/api/sessions/${session.id}`,
        {
          method: "PATCH",
          body: { action },
        },
      );
      dispatch({ type: "session", session: next });
    } catch (e) {
      dispatch({ type: "fail", error: errorMessage(e) });
    }
  }

  async function finish() {
    dispatch({ type: "busy" });
    try {
      const done = await apiFetch<{ session: PlaySession; summary: SessionSummary }>(
        `/api/sessions/${session.id}/complete`,
        { method: "POST" },
      );
      dispatch({ type: "complete_ok", session: done.session, summary: done.summary });
    } catch (e) {
      dispatch({ type: "fail", error: errorMessage(e) });
    }
  }

  async function switchToFocused(topicId: string) {
    dispatch({ type: "busy" });
    try {
      await apiFetch(`/api/sessions/${session.id}/complete`, { method: "POST" });
      const { session: next } = await apiFetch<{ session: { id: string } }>("/api/sessions", {
        body: {
          courseId: session.courseId,
          mode: "learn",
          topicId,
          timeBudgetMinutes: session.timeBudgetMinutes ?? 10,
        },
      });
      router.push(`/sessions/${next.id}`);
    } catch (e) {
      dispatch({ type: "fail", error: errorMessage(e) });
    }
  }

  const { total, answered, removed } = session.progress;
  const percent = total - removed > 0 ? Math.round((answered / (total - removed)) * 100) : 0;
  const running = session.state === "active";
  const response = currentResponse(state);
  const needsMethod = Boolean(question?.methodChoice) && !state.method;

  if (state.summary) {
    return (
      <div className="stack page-narrow">
        <h1>
          {MODE_TITLE[session.mode] ? `${MODE_TITLE[session.mode]} complete` : "Session complete"}
        </h1>
        <SessionResults
          sessionId={session.id}
          questionSetId={session.questionSetId}
          courseId={session.courseId}
          // Elsewhere the review below has each answer in full, with its explanation button.
          explainAnswers={session.revealMode === "each"}
        />
        {session.questionSetId ? (
          <div className="row">
            <StartPracticeButton
              questionSetId={session.questionSetId}
              label="Practise again"
              defaultRevealMode={session.revealMode}
            />
          </div>
        ) : null}
        {session.revealMode !== "each" ? (
          <ResultsReview items={session.items} language={session.language} />
        ) : null}
      </div>
    );
  }

  return (
    <div className={`stack ${helpAllowed ? "page-play" : "page-narrow"}`}>
      <div className="page-head">
        <div>
          <p className="crumbs">
            <Link
              href={
                session.questionSetId
                  ? `/question-sets/${session.questionSetId}/edit`
                  : `/courses/${session.courseId}`
              }
            >
              {setTitle}
            </Link>
          </p>
          <h1>{MODE_TITLE[session.mode] ?? "Practice"}</h1>
          {session.timeBudgetMinutes ? (
            <span className="badge">{session.timeBudgetMinutes} minute plan</span>
          ) : null}
          {MODE_LABEL[session.revealMode] ? (
            <span className="badge">{MODE_LABEL[session.revealMode]}</span>
          ) : null}
        </div>
        <div className="row">
          <Clock
            key={`${session.elapsedSeconds}-${session.state}`}
            seconds={session.elapsedSeconds}
            running={running}
          />
          {running ? (
            <button
              type="button"
              className="btn btn-small"
              onClick={() => patch("pause")}
              disabled={state.busy || phase === "submitting"}
            >
              Pause
            </button>
          ) : null}
          <ConfirmButton
            label="End session"
            confirmLabel="Yes, end it"
            className="btn btn-small"
            disabled={state.busy || phase === "submitting"}
            onConfirm={finish}
          />
        </div>
      </div>

      <div
        className="progress"
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${answered} of ${total - removed} answered`}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <p className="small muted">
        {answered} of {total - removed} answered
        {session.progress.retries > 0
          ? ` (includes ${session.progress.retries} ${session.progress.retries === 1 ? "retry" : "retries"})`
          : ""}
      </p>

      {session.mode === "mixed" && session.focusTopics?.length ? (
        <SwitchToFocused
          topics={session.focusTopics}
          disabled={state.busy || phase === "submitting"}
          onPick={(id) => void switchToFocused(id)}
        />
      ) : null}

      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {removed > 0 ? (
        <Alert tone="warning">
          {removed} {removed === 1 ? "question was" : "questions were"} removed from this set and
          skipped.
        </Alert>
      ) : null}

      {session.state === "paused" ? (
        <div className="card">
          <h2>Paused</h2>
          <p className="muted">The timer is stopped. Your answers so far are saved.</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => patch("resume")}
            disabled={state.busy}
          >
            Resume
          </button>
        </div>
      ) : !question ? (
        <div className="card">
          <h2>That was the last question</h2>
          <p className="muted">Finish to see how you did.</p>
          <button type="button" className="btn btn-primary" onClick={finish} disabled={state.busy}>
            Finish session
          </button>
        </div>
      ) : (
        <div className={helpAllowed ? "play-layout" : undefined}>
          <div className="stack" ref={questionRef} tabIndex={-1}>
            <form
              className="card"
              onSubmit={(e) => {
                e.preventDefault();
                if (phase === "answering") void submit();
              }}
            >
              <fieldset style={{ border: 0, padding: 0 }} disabled={phase !== "answering"}>
                {question.pass === 2 ? (
                  <p className="badge badge-warn">
                    Second try: you did not get this one right earlier
                  </p>
                ) : null}
                <legend className="question-prompt">
                  {blanksQuestion ? numberBlanks(question.prompt) : question.prompt}
                </legend>
                {question.image ? (
                  // eslint-disable-next-line @next/next/no-img-element -- an authenticated API route, not a static asset
                  <img
                    className="question-image"
                    src={question.image.url}
                    alt={question.image.alt}
                  />
                ) : null}
                {/* A find-the-bug question with line picking shows its code in the line picker. */}
                {question.codeSnippet &&
                !(
                  responseKindOf(question.type) === "code_fix" &&
                  question.bugFix?.askForLine !== false
                ) ? (
                  <CodeBlock
                    code={question.codeSnippet}
                    language={session.language}
                    numberedBlanks={blanksQuestion}
                    firstBlank={countBlankMarkers(question.prompt) + 1}
                  />
                ) : null}

                {question.methodChoice ? (
                  <fieldset className="stack-sm">
                    <legend className="small">
                      First: which approach does this question need?
                    </legend>
                    {question.methodChoice.options.map((t) => (
                      <label key={t.conceptId} className="option">
                        <input
                          type="radio"
                          name={`method-${question.questionId}`}
                          checked={state.method === t.conceptId}
                          onChange={() => dispatch({ type: "method", conceptId: t.conceptId })}
                        />
                        <span>{t.name}</span>
                      </label>
                    ))}
                  </fieldset>
                ) : null}

                {responseKindOf(question.type) === "options" ? (
                  <ul className="options">
                    {question.options.map((o) => {
                      const multiple = question.type === "mcq_multi";
                      // Per-option marks need the answer key, so only a full disclosure may draw them.
                      const feedback =
                        phase === "feedback" && state.feedback?.disclosure === "full"
                          ? state.feedback
                          : null;
                      const isCorrect =
                        feedback?.correctAnswer?.kind === "options" &&
                        feedback.correctAnswer.correctOptionIds.includes(o.id);
                      const chosenWrong =
                        feedback &&
                        state.selected.includes(o.id) &&
                        !isCorrect &&
                        feedback.outcome === "incorrect";
                      return (
                        <li key={o.id}>
                          <label
                            className={`option ${isCorrect ? "option-correct" : ""} ${chosenWrong ? "option-wrong" : ""}`}
                          >
                            <input
                              type={multiple ? "checkbox" : "radio"}
                              name={`q-${question.questionId}`}
                              checked={state.selected.includes(o.id)}
                              onChange={() =>
                                dispatch({ type: "select", optionId: o.id, multiple })
                              }
                            />
                            <span>
                              {o.text}
                              {isCorrect ? <strong> — correct answer</strong> : null}
                              {chosenWrong ? <strong> — your answer</strong> : null}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                ) : responseKindOf(question.type) === "order" && question.parsons ? (
                  <ParsonsInput
                    lines={question.parsons.lines}
                    indentMatters={question.parsons.indentMatters}
                    value={state.order}
                    disabled={phase !== "answering"}
                    onChange={(next) =>
                      dispatch({ type: "order", lineIds: next.lineIds, indents: next.indents })
                    }
                  />
                ) : responseKindOf(question.type) === "code_run" && question.writeCode ? (
                  <WriteCodeInput
                    language={question.writeCode.language}
                    starterCode={question.writeCode.starterCode}
                    tests={question.writeCode.tests}
                    runnable={question.writeCode.runnable}
                    value={state.write}
                    disabled={phase !== "answering"}
                    onCode={(code) =>
                      editCode("write_code", code, question.writeCode?.starterCode ?? "")
                    }
                    onResults={(results) => dispatch({ type: "write_results", results })}
                  />
                ) : responseKindOf(question.type) === "code_fix" ? (
                  <BugFixInput
                    code={question.codeSnippet ?? ""}
                    language={session.language}
                    askForLine={question.bugFix?.askForLine ?? true}
                    value={state.fix}
                    disabled={phase !== "answering"}
                    onPickLine={(line) => dispatch({ type: "fix_line", line })}
                    onCode={(code) => editCode("fix_code", code, question.codeSnippet ?? "")}
                    onReset={() =>
                      editCode("fix_code", question.codeSnippet ?? "", question.codeSnippet ?? "")
                    }
                  />
                ) : responseKindOf(question.type) === "blanks" ? (
                  <div className="stack-sm">
                    {state.blanks.map((value, i) => (
                      <div className="field" key={i}>
                        <label htmlFor={`blank-${i}`}>Blank {i + 1}</label>
                        <input
                          id={`blank-${i}`}
                          type="text"
                          value={value}
                          autoComplete="off"
                          onChange={(e) =>
                            dispatch({ type: "blank", index: i, value: e.target.value })
                          }
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="field">
                    <label htmlFor="answer-text">
                      {question.type === "output_prediction"
                        ? "What does it print?"
                        : "Your answer"}
                    </label>
                    <textarea
                      id="answer-text"
                      className={question.type === "output_prediction" ? "mono" : undefined}
                      value={state.text}
                      spellCheck={false}
                      onChange={(e) => dispatch({ type: "text", value: e.target.value })}
                    />
                  </div>
                )}
              </fieldset>

              {phase === "feedback" && state.feedback ? (
                <div
                  ref={feedbackRef}
                  tabIndex={-1}
                  aria-live="polite"
                  className={`result result-${state.feedback.outcome ?? "neutral"}`}
                >
                  <FeedbackBody
                    result={state.feedback}
                    question={question}
                    language={session.language}
                  />
                  {state.feedback.disclosure !== "none" && state.feedback.outcome !== "correct" ? (
                    <ExplainMistake
                      key={state.feedback.attemptId}
                      attemptId={state.feedback.attemptId}
                    />
                  ) : null}
                </div>
              ) : null}

              <div className="row" style={{ marginTop: "1rem" }}>
                {phase === "feedback" ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={refresh}
                    disabled={state.busy}
                  >
                    Next
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!response || needsMethod || phase === "submitting"}
                  >
                    {phase === "submitting" ? "Checking…" : "Submit answer"}
                  </button>
                )}
              </div>
            </form>
            <ReportButton
              key={`report-${question.questionId}`}
              questionId={question.questionId}
              onReported={refresh}
            />
          </div>
          {helpAllowed ? (
            <div className="stack">
              <HelpPanel
                key={`${session.id}-${question.questionId}-${question.pass ?? 1}`}
                sessionId={session.id}
                questionId={question.questionId}
                pass={question.pass ?? 1}
                canAsk={phase === "answering"}
                aiStatus={aiStatus}
              />
              {phase === "answering" ||
              (state.feedback?.disclosure !== "none" && state.feedback?.outcome === "incorrect") ? (
                <WalkThroughButton
                  key={`walk-${question.questionId}`}
                  questionId={question.questionId}
                  note={phase === "answering" ? "Counts as help with this question." : undefined}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
