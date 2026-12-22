import { responseKindOf } from "@/lib/exercise-types";
import { runnerVersion } from "@/lib/runner/exercise";
import type {
  AnswerResult,
  PlayQuestion,
  PlayResponse,
  PlaySession,
  SessionSummary,
} from "@/lib/client/types";

/** Where the student is in answering the current question. */
export type Phase = "answering" | "submitting" | "feedback";

export type PlayState = {
  session: PlaySession;
  phase: Phase;
  /** Selected option ids (multiple choice), the text answer, or one value per blank. */
  selected: string[];
  /** Mixed practice: the topic picked before answering, when the session asks. */
  method: string | null;
  text: string;
  blanks: string[];
  /** Parsons: the lines placed so far, in order, with their indent levels. */
  order: { lineIds: string[]; indents: number[] };
  /** Find the bug: the lines picked as wrong, and the code as the student has edited it. */
  fix: { selectedLines: number[]; code: string };
  /**
   * Write code: the student's code, and which tests it passed in the browser's runner. `results`
   * is null until every test has been run on the current code; editing the code clears it.
   */
  write: { code: string; results: { testId: string; passed: boolean }[] | null };
  /** Fixed for one question so a retry after a network failure cannot create a second attempt. */
  idempotencyKey: string | null;
  feedback: AnswerResult | null;
  summary: SessionSummary | null;
  error: string | null;
  /** True while a pause/resume/complete/next request is in flight. */
  busy: boolean;
};

export type PlayAction =
  | { type: "select"; optionId: string; multiple: boolean }
  | { type: "text"; value: string }
  | { type: "method"; conceptId: string }
  | { type: "blank"; index: number; value: string }
  | { type: "order"; lineIds: string[]; indents: number[] }
  | { type: "write_code"; code: string }
  | { type: "write_results"; results: { testId: string; passed: boolean }[] }
  | { type: "fix_line"; line: number }
  | { type: "fix_code"; code: string }
  /** Code kept in this browser from before a reload or a pause. */
  | { type: "restore_code"; code: string }
  | { type: "submit_start"; key: string }
  | {
      type: "submit_ok";
      result: AnswerResult;
      progress: { answered: number; total: number };
      requeued: boolean;
    }
  | { type: "submit_fail"; error: string }
  | { type: "busy" }
  | { type: "session"; session: PlaySession }
  | { type: "complete_ok"; session: PlaySession; summary: SessionSummary }
  | { type: "fail"; error: string };

function blankCount(question: PlayQuestion | null): number {
  return question && responseKindOf(question.type) === "blanks" ? (question.blankCount ?? 1) : 0;
}

/** Resets everything tied to one question while keeping the session. */
function forQuestion(
  session: PlaySession,
): Pick<
  PlayState,
  | "phase"
  | "selected"
  | "method"
  | "text"
  | "blanks"
  | "order"
  | "fix"
  | "write"
  | "idempotencyKey"
  | "feedback"
> {
  return {
    phase: "answering",
    selected: [],
    method: null,
    text: "",
    blanks: Array.from({ length: blankCount(session.current) }, () => ""),
    order: { lineIds: [], indents: [] },
    // The student edits a copy of the buggy program.
    fix: {
      selectedLines: [],
      code:
        session.current && responseKindOf(session.current.type) === "code_fix"
          ? (session.current.codeSnippet ?? "")
          : "",
    },
    write: {
      code:
        session.current && responseKindOf(session.current.type) === "code_run"
          ? (session.current.writeCode?.starterCode ?? "")
          : "",
      results: null,
    },
    idempotencyKey: null,
    feedback: null,
  };
}

export function initialState(session: PlaySession): PlayState {
  return {
    session,
    ...forQuestion(session),
    summary: session.state === "completed" ? summarize(session) : null,
    error: null,
    busy: false,
  };
}

/** Counts from the results the server already returned, for a session that has ended. */
export function summarize(session: PlaySession): SessionSummary {
  const answered = session.items.flatMap((i) => (i.status === "answered" ? [i] : []));
  const first = answered.filter((i) => i.pass === 1).map((i) => i.result);
  const retry = answered.filter((i) => i.pass === 2).map((i) => i.result);
  const count = (list: AnswerResult[], outcome: string) =>
    list.filter((r) => r.outcome === outcome).length;
  const firstPassItems = session.items.filter((i) => i.pass === 1);
  const removed = firstPassItems.filter((i) => i.status === "removed").length;
  return {
    totalItems: firstPassItems.length,
    answered: first.length,
    correct: count(first, "correct"),
    incorrect: count(first, "incorrect"),
    uncertain: count(first, "uncertain"),
    unanswered: firstPassItems.length - removed - first.length,
    retry: {
      total: session.progress.retries,
      answered: retry.length,
      correct: count(retry, "correct"),
      incorrect: count(retry, "incorrect"),
      uncertain: count(retry, "uncertain"),
    },
    revealMode: session.revealMode,
    elapsedSeconds: session.elapsedSeconds,
  };
}

export function playReducer(state: PlayState, action: PlayAction): PlayState {
  switch (action.type) {
    case "select": {
      if (state.phase !== "answering") return state;
      const selected = action.multiple
        ? state.selected.includes(action.optionId)
          ? state.selected.filter((id) => id !== action.optionId)
          : [...state.selected, action.optionId]
        : [action.optionId];
      return { ...state, selected, error: null };
    }
    case "method":
      return { ...state, method: action.conceptId };
    case "text":
      return state.phase === "answering" ? { ...state, text: action.value, error: null } : state;
    case "blank":
      return state.phase === "answering"
        ? {
            ...state,
            blanks: state.blanks.map((b, i) => (i === action.index ? action.value : b)),
            error: null,
          }
        : state;
    case "order":
      return state.phase === "answering"
        ? { ...state, order: { lineIds: action.lineIds, indents: action.indents }, error: null }
        : state;
    case "write_code":
      // New code means the earlier test results no longer describe it.
      return state.phase === "answering"
        ? { ...state, write: { code: action.code, results: null }, error: null }
        : state;
    case "write_results":
      return state.phase === "answering"
        ? { ...state, write: { ...state.write, results: action.results }, error: null }
        : state;
    case "fix_line": {
      if (state.phase !== "answering") return state;
      const picked = state.fix.selectedLines;
      const selectedLines = picked.includes(action.line)
        ? picked.filter((n) => n !== action.line)
        : [...picked, action.line].sort((a, b) => a - b);
      return { ...state, fix: { ...state.fix, selectedLines }, error: null };
    }
    case "fix_code":
      return state.phase === "answering"
        ? { ...state, fix: { ...state.fix, code: action.code }, error: null }
        : state;
    case "restore_code": {
      if (state.phase !== "answering" || !state.session.current) return state;
      const kind = responseKindOf(state.session.current.type);
      if (kind === "code_run" && state.write.code !== action.code) {
        return { ...state, write: { code: action.code, results: null } };
      }
      if (kind === "code_fix" && state.fix.code !== action.code) {
        return { ...state, fix: { ...state.fix, code: action.code } };
      }
      return state;
    }
    case "submit_start":
      if (state.phase !== "answering") return state;
      return {
        ...state,
        phase: "submitting",
        idempotencyKey: state.idempotencyKey ?? action.key,
        error: null,
      };
    case "submit_ok": {
      if (state.phase !== "submitting") return state;
      return {
        ...state,
        phase: "feedback",
        feedback: action.result,
        // The server's counts are authoritative: a wrong answer in requeue mode adds a retry.
        session: {
          ...state.session,
          progress: {
            ...state.session.progress,
            answered: action.progress.answered,
            total: action.progress.total,
            retries: state.session.progress.retries + (action.requeued ? 1 : 0),
          },
        },
      };
    }
    case "submit_fail":
      // Back to answering with the same idempotency key, so retrying is safe.
      return state.phase === "submitting"
        ? { ...state, phase: "answering", error: action.error }
        : state;
    case "busy":
      return { ...state, busy: true, error: null };
    case "session":
      return {
        ...state,
        ...forQuestion(action.session),
        session: action.session,
        busy: false,
        error: null,
      };
    case "complete_ok":
      return {
        ...state,
        ...forQuestion(action.session),
        session: action.session,
        summary: action.summary,
        busy: false,
        error: null,
      };
    case "fail":
      return { ...state, busy: false, error: action.error };
  }
}

/** What to send for the current question, or null while the answer is still incomplete. */
export function currentResponse(state: PlayState): PlayResponse | null {
  const q = state.session.current;
  if (!q) return null;
  // The registry says what shape of answer each type takes; play only knows the shapes.
  switch (responseKindOf(q.type)) {
    case "options":
      return state.selected.length > 0
        ? { kind: "options", selectedOptionIds: state.selected }
        : null;
    case "blanks":
      return state.blanks.length > 0 && state.blanks.every((b) => b.trim() !== "")
        ? { kind: "blanks", values: state.blanks }
        : null;
    case "text":
      return state.text.trim() !== "" ? { kind: "text", text: state.text } : null;
    case "order":
      return state.order.lineIds.length > 0
        ? { kind: "order", lineIds: state.order.lineIds, indents: state.order.indents }
        : null;
    case "code_run":
      return state.write.results && state.write.code.trim() !== ""
        ? {
            kind: "code_run",
            code: state.write.code,
            results: state.write.results,
            runnerVersion: runnerVersion(q.writeCode?.language ?? ""),
          }
        : null;
    case "code_fix": {
      const askForLine = q.bugFix?.askForLine ?? true;
      if (state.fix.code.trim() === "") return null;
      if (askForLine && state.fix.selectedLines.length === 0) return null;
      return {
        kind: "code_fix",
        ...(state.fix.selectedLines.length > 0 ? { selectedLines: state.fix.selectedLines } : {}),
        code: state.fix.code,
      };
    }
  }
}
