import type { QuestionType } from "@/lib/exercise-types/shared";
import type { AnswerNotes, ShownNote } from "@/lib/schemas/answer-notes";
import type { Mistake } from "@/lib/mistake";
/** JSON shapes the browser receives from the app's own API (dates arrive as strings). */

export type AnchorView = {
  type: string;
  index?: number;
  page?: number;
  slide?: number;
  line?: number;
};

export type WarningView = { code: string; message: string; anchor?: AnchorView };

export type ImportOption = { id: string; text: string };

export type ImportQuestionPayload = {
  kind: "question";
  type: "mcq_single" | "mcq_multi";
  prompt: string;
  /** The prompt as written, set when a leading question number was removed. */
  originalPrompt?: string | null;
  /** The picture that came with the question. Its description may still be empty. */
  image?: { imageId: string; alt: string } | null;
  codeSnippet?: string | null;
  explanation?: string | null;
  options: ImportOption[];
  correctOptionIds: string[];
};

export type ImportItemView = {
  id: string;
  position: number;
  kind: "question" | "material";
  payload: ImportQuestionPayload | { kind: "material"; text: string };
  warnings: WarningView[];
  decision: "pending" | "accepted" | "edited" | "excluded";
  sources: { ordinal: number; kind: string; text: string; location: string }[];
};

/** A content job as the browser sees it (`jobView`): progress only, never its saved state. */
export type JobView = {
  id: string;
  type: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number;
  stepLabel: string;
  error: string | null;
  retryAt: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type ImportView = {
  id: string;
  courseId: string;
  status: "processing" | "extracted" | "reviewing" | "published" | "failed";
  errorMessage: string | null;
  /** The content job reading a large file, or null for a file read during the upload. */
  job: JobView | null;
  warnings: WarningView[];
  publishedQuestionSetId: string | null;
  source: { id: string; filename: string; sizeBytes: number } | null;
  items: ImportItemView[];
};

export type SupportedFormat = { extension: string; label: string };

export function describeAnchor(anchor?: AnchorView): string {
  if (!anchor) return "";
  if (anchor.type === "docx_paragraph" && anchor.index !== undefined)
    return `paragraph ${anchor.index + 1}`;
  if (anchor.type === "pdf_page" && anchor.page) return `page ${anchor.page}`;
  if (anchor.type === "slide" && anchor.slide) return `slide ${anchor.slide}`;
  if (anchor.type === "line" && anchor.line) return `line ${anchor.line}`;
  return "";
}

/** Every exercise type, from the registry (`src/lib/exercise-types`). */
export type { QuestionType };

export type OwnerAnswerKey =
  | { kind: "options"; correctOptionIds: string[] }
  | {
      kind: "text";
      accepted: string[];
      caseSensitive: boolean;
      nearMiss?: boolean;
      exactWhitespace?: boolean;
    }
  | { kind: "blanks"; blanks: string[][]; caseSensitive: boolean; nearMiss?: boolean }
  | {
      kind: "order";
      lineIds: string[];
      indents: number[];
      indentMatters?: boolean;
      alternatives?: { lineIds: string[]; indents: number[] }[];
    }
  | {
      kind: "code_fix";
      bugLines: number[];
      fixes: string[];
      ignoreIndentation?: boolean;
      original?: string;
    }
  | { kind: "reference"; solution: string }
  | { kind: "unresolved" };

/** A question as its owner sees it in the editor (includes the answer key). */
export type OwnerQuestionView = {
  id: string;
  questionSetId: string;
  position: number;
  status: "active" | "excluded" | "reported";
  revisionId: string;
  revisionNumber: number;
  type: QuestionType;
  prompt: string;
  codeSnippet: string | null;
  options: ImportOption[];
  answerKey: OwnerAnswerKey;
  /** Type-specific content, e.g. a Parsons problem's lines. Null for other types. */
  exercise?: unknown;
  explanation: string | null;
  answerNotes?: AnswerNotes | null;
  origin: string;
  evidenceStatus: string;
  image?: { id: string; url: string; alt: string } | null;
};

export type PlayOption = { id: string; text: string };

export type TopicOption = { conceptId: string; name: string };

export type PlayQuestion = {
  questionId: string;
  revisionNumber: number;
  type: QuestionType;
  prompt: string;
  codeSnippet: string | null;
  /** The picture this question shows, if any. Only the owner of the question can load it. */
  image?: { id: string; url: string; alt: string } | null;
  options: PlayOption[];
  /** Mixed practice, when asked: pick which of these applies before answering. */
  methodChoice?: { options: TopicOption[] };
  /** Only for fill-in questions: how many answers to collect. */
  blankCount?: number;
  /** Only for Parsons problems: the lines, shuffled, and whether indentation counts. */
  parsons?: { lines: { id: string; text: string }[]; indentMatters: boolean };
  /** Only for write-code questions: the language, starter code and the (public) tests. */
  writeCode?: {
    language: string;
    starterCode: string;
    tests: import("@/lib/exercise-types/write-code").WriteCodeTest[];
    runnable: boolean;
  };
  /** Only for find-the-bug questions: whether to pick the wrong line before fixing it. */
  bugFix?: { askForLine: boolean };
  /** 2 when this is the retry of a question answered wrongly earlier. */
  pass?: 1 | 2;
};

/** One test of a write-code answer, as the student's browser reports it. */
export type CodeTestResult = {
  testId: string;
  passed: boolean;
  /** For the first failed test: what the program produced, or why it did not finish. */
  got?: string;
  shortened?: boolean;
  problem?: "error" | "timeout";
};

export type PlayResponse =
  | { kind: "options"; selectedOptionIds: string[] }
  | { kind: "text"; text: string }
  | { kind: "blanks"; values: string[] }
  | { kind: "order"; lineIds: string[]; indents: number[] }
  | { kind: "code_fix"; selectedLines?: number[]; code: string }
  | {
      kind: "code_run";
      code: string;
      results: CodeTestResult[];
      runnerVersion: string;
    };

export type CorrectAnswer =
  | { kind: "options"; correctOptionIds: string[] }
  | { kind: "text"; accepted: string[] }
  | { kind: "blanks"; blanks: string[][] }
  | { kind: "order"; lineIds: string[]; indents: number[] }
  | { kind: "code_fix"; bugLines: number[]; fixes: string[] }
  | { kind: "reference"; solution: string }
  | { kind: "unresolved" };

/** How much of a result the server revealed: everything, only right/wrong, or nothing yet. */
export type Disclosure = "full" | "verdict" | "none";

export type RevealMode = "each" | "end" | "requeue";

export type { Explanation } from "@/lib/schemas/explanation";

export type AnswerResult = {
  attemptId: string;
  /** 1 for the first answer, 2 for the single retry of a wrong answer (requeue mode). */
  pass: 1 | 2;
  disclosure: Disclosure;
  response: PlayResponse;
  submittedAt: string;
  /** Mixed practice: which of two confusable topics this was, and how to tell them apart. */
  contrast?: {
    topics: TopicOption[];
    clue: string;
    conceptId: string;
    chosenConceptId: string | null;
    methodCorrect: boolean | null;
  };
  /** "self": the student's own browser ran the code (practice only, never scored). */
  checkedBy?: "server" | "self";
  /** Present for `verdict` and `full`. */
  outcome?: "correct" | "incorrect" | "uncertain";
  isCorrect?: boolean | null;
  /** Present for `verdict` and `full`: what was wrong, if more can be said than the verdict. */
  mistake?: Mistake | null;
  /** The author's notes on this very answer; held back while they would give a retry away. */
  notes?: ShownNote[];
  /** Present only for `full`. */
  correctAnswer?: CorrectAnswer;
  explanation?: string | null;
};

export type PlayItem =
  | { questionId: string; position: number; pass: 1 | 2; status: "pending" | "removed" }
  | {
      questionId: string;
      position: number;
      pass: 1 | 2;
      status: "answered";
      result: AnswerResult;
      /** Present once the session has ended, so the results can be reviewed. */
      question?: PlayQuestion;
    };

export type PlaySession = {
  id: string;
  /** Null for a planned review or exam session, which draws from the whole course. */
  questionSetId: string | null;
  courseId: string;
  /** The course language, for code highlighting. Null for a non-programming course. */
  language: string | null;
  mode: string;
  revealMode: RevealMode;
  /** Mixed practice: topics the student can switch to focused practice on. */
  focusTopics?: TopicOption[];
  /** Set for planned review and exam sessions: new questions stop once it is used up. */
  timeBudgetMinutes: number | null;
  state: "active" | "paused" | "completed" | "abandoned";
  startedAt: string;
  completedAt: string | null;
  elapsedSeconds: number;
  currentIndex: number;
  progress: { total: number; answered: number; removed: number; retries: number };
  items: PlayItem[];
  current: PlayQuestion | null;
};

export type SessionSummary = {
  /** Questions in the session, counted once. The counts below are first tries only. */
  totalItems: number;
  answered: number;
  correct: number;
  incorrect: number;
  uncertain: number;
  /** Code you ran yourself (practice, not scored); included in the counts above. */
  selfChecked?: number;
  selfCheckedCorrect?: number;
  unanswered: number;
  /** Second tries of wrong answers (requeue mode). */
  retry: { total: number; answered: number; correct: number; incorrect: number; uncertain: number };
  revealMode: RevealMode;
  elapsedSeconds: number;
};

/** A rewrite of a question, as the editor shows it (the same shape for a fresh and a saved one). */
export type RewriteContent = {
  type: QuestionType;
  prompt: string;
  codeSnippet?: string | null;
  explanation?: string | null;
  options?: ImportOption[];
  correctOptionIds?: string[];
  accepted?: string[];
  blanks?: string[][];
};

export type RewriteProposalView = {
  mode: "rephrase" | "vary_numbers" | "add_explanation";
  baseRevisionId: string;
  content: RewriteContent;
  origin: string;
  evidenceStatus: string;
  warnings: string[];
};

export type SavedRewriteView = {
  id: string;
  questionId: string;
  mode: RewriteProposalView["mode"];
  content: RewriteContent;
  origin: string;
  evidenceStatus: string;
  stale: boolean;
  createdAt: string;
};

/** One named check of a question, as the review queue shows it. */
export type CheckResultView = {
  name:
    | "schema_valid"
    | "supported_type"
    | "correct_option_count"
    | "source_ids"
    | "excerpt_fidelity"
    | "explanation_answer_agreement"
    | "imported_key_agreement";
  result: "pass" | "fail" | "not_applicable";
  reasonCode?: string;
};

export type QueueQuestionView = {
  kind: "question";
  setId: string;
  setTitle: string;
  question: OwnerQuestionView;
  checks: CheckResultView[];
  /** Required checks that failed when this revision was made and still block approval. */
  recordedFailures: string[];
  keyConflict: boolean;
  importedKey: OwnerAnswerKey | null;
  citations: { segmentId: string; filename: string; location: string; excerpt: string | null }[];
};

export type QueueRewriteView = {
  kind: "rewrite";
  id: string;
  questionId: string;
  setId: string;
  setTitle: string;
  mode: "rephrase" | "vary_numbers" | "add_explanation";
  content: RewriteContent;
  stale: boolean;
  checks: CheckResultView[];
  keyConflict: boolean;
};

export type QueueReportView = {
  id: string;
  questionId: string;
  reason: "wrong_answer" | "unclear" | "broken" | "other";
  details: string;
  prompt: string;
  setId: string;
  setTitle: string;
  /** Whether the question was edited after it was reported. */
  edited: boolean;
};

export type ReviewQueueView = {
  questions: QueueQuestionView[];
  rewrites: QueueRewriteView[];
  reports?: QueueReportView[];
};

/** `GET /api/today?courseId=`: the recommended session for one course. Metadata only. */
export type TodayPlan = {
  course: { id: string; title: string };
  recommendedBudgetMinutes: number;
  /** Minutes for the recommended budget; 0 when nothing is available. */
  estimatedDurationMinutes: number;
  reasons: string[];
  budgetOptions: number[];
  options: { minutes: number; questionCount: number; limitedBy: "budget" | "content" | null }[];
  availableCount: number;
  dueCount: number;
  newCount: number;
  deferredDueCount: number;
  limitedBy: "budget" | "content" | null;
  liveSessionId?: string;
  /** Approved topics of the course, for "Learn a topic". */
  topics?: { id: string; name: string }[];
  /** Topics a finished lesson asked to check again. */
  checks?: { conceptId: string; topic: string }[];
};

/** `GET /api/sessions/:id/results`: the finished-session report, from the server's own records. */
export type SessionResults = {
  answers: {
    attemptId: string;
    questionId: string;
    prompt: string;
    pass: number;
    /** The grade that counts now. */
    outcome: "correct" | "incorrect" | "uncertain";
    override: { outcome: "correct" | "incorrect" | "uncertain"; reason: string } | null;
    reported: boolean;
    canOverride: boolean;
  }[];
  sessionId: string;
  mode: string;
  revealMode: RevealMode;
  state: "completed" | "abandoned";
  timeBudgetMinutes: number | null;
  elapsedSeconds: number;
  /** Distinct questions answered, against `attempts`, which also counts retries. */
  uniqueQuestions: number;
  attempts: number;
  firstPass: {
    answered: number;
    independentCorrect: number;
    assistedCorrect: number;
    incorrect: number;
    uncertain: number;
    /** Answers whose code you ran yourself: practice, not scored. Included in the counts above. */
    selfChecked?: number;
    selfCheckedCorrect?: number;
    unanswered: number;
  };
  retry: { total: number; answered: number; correct: number; incorrect: number; uncertain: number };
  /** Mixed practice: picks of the method, apart from the answers. */
  method?: { asked: number; correct: number } | null;
  originalQuestions: number;
  generatedQuestions: number;
  questionSetsNeedingPractice: {
    questionSetId: string;
    title: string;
    missed: number;
    assisted: number;
    unchecked: number;
  }[];
  nextReviewAt: string | null;
  reviewNotice: string | null;
};

export type HelpAction =
  "small_hint" | "explain_step" | "why_wrong" | "similar_example" | "full_explanation";

/** What the help route returns once an answer has been checked and recorded. */
export type HelpResult = {
  id: string;
  questionId: string;
  pass: 1 | 2;
  action: HelpAction;
  level: string;
  text: string;
  citations: { segmentId: string; href: string; filename: string; location: string }[];
  sourceSupported: boolean;
  uncertainty?: string;
  origin: "approved" | "ai_proposed";
  servedAs: "requested" | "fallback_hint";
};

/** `GET /api/ai/status`. Server availability only; practice never depends on it. */
export type AiStatus = {
  state: "available" | "paused" | "disabled";
  message: string;
  retryAt?: string;
};

/** `GET/POST /api/question-sets/:id/share`. Never anything about students. */
export type ShareStatus = {
  share: { code: string; path: string; title: string; createdAt: string } | null;
  sharedCount: number;
  leftOutCount: number;
};
