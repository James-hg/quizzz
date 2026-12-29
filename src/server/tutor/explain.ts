import "server-only";
import { and, desc, eq, inArray, isNull, lt, not } from "drizzle-orm";
import { parsonsExercise } from "@/lib/exercise-types/parsons";
import type { Mistake } from "@/lib/mistake";
import {
  HELP_ACTION_LEVEL,
  explanationOutputSchema,
  helpEventInputSchema,
  type AnswerKey,
  type Explanation,
  type ExplanationFeedback,
  type ExplanationOutput,
  type QuestionResponse,
} from "@/lib/schemas";
import { DEFAULT_GEMINI_MODEL } from "@/server/ai";
import { AiBusy, AiInvalidOutput, AiUnavailable } from "@/server/ai/errors";
import { requireAi, withAiOperation } from "@/server/ai/guard";
import { DATA_NOT_INSTRUCTIONS, delimitData } from "@/server/ai/prompt";
import type { AiProvider } from "@/server/ai/provider";
import { OPERATION_DEADLINE_MS } from "@/server/ai/usage";
import { requireUser } from "@/server/auth/session";
import type { Database } from "@/server/db";
import { parseRevisionJson } from "@/server/db/repositories/questions";
import {
  answerExplanations,
  attempts,
  gradingOverrides,
  helpEvents,
  questionRevisions,
  studySessions,
} from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { describeMistake, limitMistake } from "@/server/feedback/mistake";
import { notesForAttempt, type ShownNote } from "@/server/feedback/notes";
import { ApiError, conflict, forbidden, notFound } from "@/server/http/errors";
import { loadImagesForRevisions } from "@/server/images/service";
import { getOwnedSegment, type CitationSegment } from "@/server/retrieval/segments";
import { disclosureFor, isEnded, type Pass } from "@/server/sessions/reveal";
import { lockSession } from "@/server/sessions/service";
import {
  CODE_RULE,
  MAX_PASSAGE_CHARS,
  passagesFor,
  refusesHelp,
  toCitations,
  type PromptPassage,
} from "./help";
import { isCodeExercise } from "./leak";

/**
 * "Why was I wrong?" for one stored answer, wrong or unchecked, at any time the student may see
 * something about it. What may be said follows what they may already see (`disclosureFor`):
 * while a retry is pending the explanation must not give the answer away, and it counts as help
 * with the retry. The stored attempt is only ever read.
 */

export const EXPLAIN_PROMPT_VERSION = "explain-v2";
const CALL_OPTIONS = { timeoutMs: 25_000, temperature: 0.3 } as const;
const MAX_EARLIER_ANSWERS = 2;
/** A claim older than any call can be has been left by a process that died. */
const ABANDONED_AFTER_MS = OPERATION_DEADLINE_MS + 15_000;
const WAIT_STEP_MS = 250;

type Attempt = typeof attempts.$inferSelect;
type Session = typeof studySessions.$inferSelect;
type Revision = ReturnType<typeof parseRevisionJson<typeof questionRevisions.$inferSelect>>;
type Row = typeof answerExplanations.$inferSelect;
type Level = "verdict" | "full";

type Subject = {
  userId: string;
  attempt: Attempt;
  session: Session;
  revision: Revision;
  disclosure: Level;
};

// ---------------------------------------------------------------- what is being explained

async function resolveSubject(db: Database, userId: string, attemptId: string): Promise<Subject> {
  const [found] = await db
    .select({ attempt: attempts, session: studySessions, override: gradingOverrides.outcome })
    .from(attempts)
    .innerJoin(studySessions, eq(attempts.sessionId, studySessions.id))
    .leftJoin(gradingOverrides, eq(gradingOverrides.attemptId, attempts.id))
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId)));
  if (!found) throw notFound("Answer not found");
  const { attempt, session } = found;

  const disclosure = disclosureFor({
    mode: session.revealMode,
    sessionEnded: isEnded(session.state),
    pass: attempt.pass as Pass,
    outcome: attempt.gradingOutcome,
    retryAnswered: await retryAnswered(db, attempt),
  });
  if (disclosure === "none") {
    throw forbidden(
      "Explanations are available after you finish this session.",
      session.mode === "exam" ? "help_disabled_in_exam" : "help_not_available_yet",
    );
  }
  if ((found.override ?? attempt.gradingOutcome) === "correct") {
    throw conflict("This answer counts as correct.", "nothing_to_explain");
  }

  const [row] = await db
    .select()
    .from(questionRevisions)
    .where(eq(questionRevisions.id, attempt.questionRevisionId));
  return { userId, attempt, session, revision: parseRevisionJson(row!), disclosure };
}

async function retryAnswered(db: Database, attempt: Attempt): Promise<boolean> {
  const [retry] = await db
    .select({ id: attempts.id })
    .from(attempts)
    .where(
      and(
        eq(attempts.sessionId, attempt.sessionId),
        eq(attempts.questionId, attempt.questionId),
        eq(attempts.pass, 2),
      ),
    );
  return Boolean(retry);
}

/** Earlier wrong answers to this question, oldest first, leaving out any still being held back. */
async function earlierWrongAnswers(db: Database, { userId, attempt }: Subject) {
  const rows = await db
    .select({ response: attempts.response, revision: questionRevisions })
    .from(attempts)
    .innerJoin(studySessions, eq(attempts.sessionId, studySessions.id))
    .innerJoin(questionRevisions, eq(attempts.questionRevisionId, questionRevisions.id))
    .where(
      and(
        eq(attempts.userId, userId),
        eq(attempts.questionId, attempt.questionId),
        eq(attempts.gradingOutcome, "incorrect"),
        lt(attempts.submittedAt, attempt.submittedAt),
        // An exam or end-of-session set that is still running has not shown these yet.
        not(
          and(
            eq(studySessions.revealMode, "end"),
            inArray(studySessions.state, ["active", "paused"]),
          )!,
        ),
      ),
    )
    .orderBy(desc(attempts.submittedAt))
    .limit(MAX_EARLIER_ANSWERS);
  return rows
    .reverse()
    .map((r) => answerAsData(parseRevisionJson(r.revision), r.response as QuestionResponse));
}

// ---------------------------------------------------------------- the prompt

type Content = Pick<Revision, "options" | "exercise">;

/** Choices and lines by their text: the student never sees ids or letters. */
const choiceText = (revision: Content, id: string) =>
  revision.options.find((o) => o.id === id)?.text ?? "(a choice that was removed)";

function program(revision: Content, lineIds: string[], indents: number[]): string {
  const parsed = parsonsExercise.safeParse(revision.exercise);
  const text = new Map(parsed.success ? parsed.data.lines.map((l) => [l.id, l.text]) : []);
  return lineIds
    .map((id, i) => `${"    ".repeat(indents[i] ?? 0)}${text.get(id) ?? "?"}`)
    .join("\n");
}

function answerAsData(revision: Content, response: QuestionResponse): unknown {
  switch (response.kind) {
    case "options":
      return { chose: response.selectedOptionIds.map((id) => choiceText(revision, id)) };
    case "order":
      return { program: program(revision, response.lineIds, response.indents) };
    case "code_fix":
      return { linesPicked: response.selectedLines ?? [], program: response.code };
    case "code_run":
      // What the student's own browser reported: as untrusted as the code itself.
      return { program: response.code, testResults: response.results };
    case "blanks":
      return { blanks: response.values };
    default:
      return { text: response.text };
  }
}

function keyAsData(revision: Content, key: AnswerKey): unknown {
  if (key.kind === "options") return key.correctOptionIds.map((id) => choiceText(revision, id));
  if (key.kind === "order") return program(revision, key.lineIds, key.indents);
  if (key.kind === "text") return key.accepted;
  if (key.kind === "blanks") return key.blanks;
  if (key.kind === "reference") return key.solution;
  if (key.kind === "code_fix") return { bugLines: key.bugLines, fixes: key.fixes };
  return null;
}

function mistakeAsData(revision: Content, mistake: Mistake): unknown {
  if (mistake.kind === "wrong_choice") {
    return { kind: mistake.kind, chose: choiceText(revision, mistake.optionId) };
  }
  if (mistake.kind === "wrong_choices" && mistake.wrongOptionIds) {
    const { wrongOptionIds, ...rest } = mistake;
    return { ...rest, wronglyChosen: wrongOptionIds.map((id) => choiceText(revision, id)) };
  }
  return mistake;
}

const noteData = (revision: Content, notes: ShownNote[]) =>
  notes.map(({ note, optionId, blank }) => ({
    note,
    ...(optionId ? { about: choiceText(revision, optionId) } : {}),
    ...(blank ? { blank } : {}),
  }));

export type ExplainTurn = {
  revision: Revision;
  response: QuestionResponse;
  outcome: Attempt["gradingOutcome"];
  /** A retry is still to come, so the correct answer is hidden. */
  protectedRetry: boolean;
};

export function buildExplainPrompt(
  turn: ExplainTurn,
  earlier: unknown[],
  passages: PromptPassage[],
  imageAlt: string | null,
) {
  const { revision, protectedRetry } = turn;
  const code = isCodeExercise(revision);
  const found = describeMistake(revision, turn.response);
  // While a retry is pending the model is told only what the student has been told.
  const mistake = protectedRetry ? limitMistake(found, "verdict", revision) : found;

  const system = [
    "You are a patient tutor. A student answered one practice question, and you explain to them what went wrong. Write to them as 'you', in plain words, and keep it short.",
    'Reply as JSON. "likelyThinking": what they were probably thinking, as a guess, in one or two sentences. "whyItFails": why that does not work in this question, showing a concrete input, value or line. "checkNextTime": one thing to check next time, in one sentence.',
    'Also set "citedSegmentIds", "sourceSupported" and, if you are unsure of something, "uncertainty".',
    "A teacher's note on this answer, when there is one, says why students give it. Build on it and do not contradict it.",
    turn.outcome === "uncertain"
      ? "The app could not check this answer automatically. Do not call it wrong unless you can show why."
      : "",
    protectedRetry
      ? "The student will try this question again. Do not state or give away the correct answer in any field: not a right choice, value, output, order of lines or corrected code."
      : "The student has been shown the correct answer, so you may refer to it.",
    code ? CODE_RULE : "",
    revision.options.length
      ? "The student sees the choices without letters or numbers, in an order of their own. Name a choice by its text, never by a letter or position, even where the explanation in the data uses one."
      : "",
    "Cite a passage only by the id given with it, and only if the text really relies on it. Otherwise use an empty citedSegmentIds and sourceSupported false.",
    imageAlt !== null
      ? "The question has a picture that you cannot see; you only have its description. Do not guess at detail it lacks."
      : "",
    DATA_NOT_INSTRUCTIONS,
  ]
    .filter(Boolean)
    .join(" ");

  const question = {
    type: revision.type,
    prompt: revision.prompt,
    code: revision.codeSnippet ?? null,
    choices: revision.options.map((o) => o.text),
    exercise: revision.exercise ?? null,
    image: imageAlt === null ? null : { altText: imageAlt },
    // Needed to explain well; the rules and the check of the reply keep it from being shown.
    correctAnswer: keyAsData(revision, revision.answerKey),
    explanation: revision.explanation ?? null,
  };
  const parts = [
    delimitData("question", JSON.stringify(question), 20_000),
    delimitData("student answer", JSON.stringify(answerAsData(revision, turn.response)), 6_000),
  ];
  if (mistake) {
    parts.push(
      delimitData("what differs", JSON.stringify(mistakeAsData(revision, mistake)), 2_000),
    );
  }
  // The author's own words about this answer, as far as the student may see them.
  const notes = notesForAttempt(
    revision,
    { response: turn.response, gradingOutcome: turn.outcome },
    protectedRetry ? "verdict" : "full",
  );
  if (notes.length) {
    const data = JSON.stringify(noteData(revision, notes));
    parts.push(delimitData("teacher's note on this answer", data, 3_000));
  }
  if (earlier.length) {
    parts.push(delimitData("earlier wrong answers", JSON.stringify(earlier), 4_000));
  }
  for (const p of passages) {
    parts.push(
      delimitData(`passage ${p.id} from ${p.filename} ${p.location}`, p.text, MAX_PASSAGE_CHARS),
    );
  }
  return { system, prompt: parts.join("\n\n") };
}

// ---------------------------------------------------------------- checking the reply

const BY_LETTER = [
  /\b(?:[Oo]ption|[Cc]hoice|[Aa]nswer|[Ll]etter)s?\s+\(?([A-H])\)?(?![\p{L}\p{N}_'])/gu,
  /\b([B-H]) is (?:the )?(?:correct|right|wrong|incorrect)\b/g,
];

/**
 * Whether a reply calls a choice by a letter the student has never seen. A letter the question
 * itself uses (a class `B`, a choice that reads "A") is a name, not a label.
 */
export function namesChoiceByLetter(text: string, revision: Revision): boolean {
  if (revision.options.length === 0) return false;
  const used = [
    revision.prompt,
    revision.codeSnippet ?? "",
    ...revision.options.map((o) => o.text),
  ].join("\n");
  return BY_LETTER.some((pattern) =>
    [...text.matchAll(pattern)].some(
      (match) => !new RegExp(`(?<![\\p{L}\\p{N}_])${match[1]}(?![\\p{L}\\p{N}_])`, "u").test(used),
    ),
  );
}

/**
 * Checks a model's proposal before anything is shown. Every part the student would read is
 * checked together: it must not give away a hidden answer or a solution, and only passages that
 * were supplied can be cited. Throws AiInvalidOutput for a proposal that cannot be shown.
 */
export function shapeExplanation(
  turn: Pick<ExplainTurn, "revision" | "protectedRetry">,
  output: ExplanationOutput,
  passages: PromptPassage[],
) {
  const shown = [
    output.likelyThinking,
    output.whyItFails,
    output.checkNextTime,
    output.uncertainty ?? "",
  ].join("\n");
  const rules = { action: "why_wrong", ...turn } as const;
  if (refusesHelp(rules, shown)) throw new AiInvalidOutput();
  if (namesChoiceByLetter(shown, turn.revision)) throw new AiInvalidOutput();

  const supplied = new Set(passages.map((p) => p.id));
  const cited = [...new Set(output.citedSegmentIds)].filter((id) => supplied.has(id));
  const sourceSupported = output.sourceSupported && cited.length > 0;
  return {
    content: {
      likelyThinking: output.likelyThinking,
      whyItFails: output.whyItFails,
      checkNextTime: output.checkNextTime,
      sourceSupported,
      ...(output.uncertainty ? { uncertainty: output.uncertainty } : {}),
    },
    sourceSegmentIds: sourceSupported ? cited : [],
  };
}

async function generate(db: Database, subject: Subject, provider: AiProvider) {
  const { attempt, revision, session, userId } = subject;
  const protectedRetry = subject.disclosure === "verdict";
  const imageAlt = (await loadImagesForRevisions(db, [revision.id])).get(revision.id)?.alt ?? null;
  const passages = await passagesFor(db, {
    userId,
    courseId: session.courseId,
    protectedRetry,
    revision,
  });
  const turn: ExplainTurn = {
    revision,
    response: attempt.response as QuestionResponse,
    outcome: attempt.gradingOutcome,
    protectedRetry,
  };
  const { system, prompt } = buildExplainPrompt(
    turn,
    await earlierWrongAnswers(db, subject),
    passages,
    imageAlt,
  );
  const started = Date.now();
  const output = await withAiOperation(db, { userId, route: "explain" }, provider, (m) =>
    m.generateStructured(prompt, explanationOutputSchema, { system, ...CALL_OPTIONS }),
  );
  return {
    ...shapeExplanation(turn, output, passages),
    provider: provider.name,
    model: getEnv().GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL,
    promptVersion: EXPLAIN_PROMPT_VERSION,
    latencyMs: Date.now() - started,
  };
}

// ---------------------------------------------------------------- one call, one row

const rowFor = (db: Database, attemptId: string, disclosure: Level) =>
  db
    .select()
    .from(answerExplanations)
    .where(
      and(
        eq(answerExplanations.attemptId, attemptId),
        eq(answerExplanations.disclosure, disclosure),
      ),
    )
    .then((rows) => rows[0]);

/** The claim on a row that is still being written, as long as nobody else has taken it over. */
const myClaim = (row: Row) =>
  and(
    eq(answerExplanations.id, row.id),
    eq(answerExplanations.claimedAt, row.claimedAt),
    isNull(answerExplanations.content),
  );

/**
 * The row for this answer and level: already written, or claimed by this request to write it.
 * A second request arriving while the first is writing waits for the same text.
 */
async function claim(db: Database, subject: Subject): Promise<{ row: Row; mine: boolean }> {
  const { userId, attempt, disclosure } = subject;
  const [created] = await db
    .insert(answerExplanations)
    // Set here, not by the database, so it compares exactly when read back.
    .values({ userId, attemptId: attempt.id, disclosure, claimedAt: new Date() })
    .onConflictDoNothing()
    .returning();
  if (created) return { row: created, mine: true };

  const deadline = Date.now() + ABANDONED_AFTER_MS;
  while (Date.now() < deadline) {
    const row = await rowFor(db, attempt.id, disclosure);
    // The request that was writing it failed.
    if (!row) throw new AiUnavailable("The explanation could not be written. Try again.");
    if (row.content) return { row, mine: false };
    if (Date.now() - row.claimedAt.getTime() > ABANDONED_AFTER_MS) {
      const [taken] = await db
        .update(answerExplanations)
        .set({ claimedAt: new Date() })
        .where(myClaim(row))
        .returning();
      if (taken) return { row: taken, mine: true };
    }
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }
  throw new AiBusy("This explanation is still being written. Try again in a moment.");
}

/**
 * Stores what was written. While a retry is still to come it is also recorded as help with that
 * retry, under the session lock, so the retry counts as answered with help.
 */
async function save(
  db: Database,
  subject: Subject,
  claimed: Row,
  written: Awaited<ReturnType<typeof generate>>,
): Promise<Row> {
  const { userId, attempt } = subject;
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    if (subject.disclosure === "verdict") {
      await lockSession(database, userId, attempt.sessionId);
      if (!(await retryAnswered(database, attempt))) {
        const { likelyThinking, whyItFails, checkNextTime } = written.content;
        const event = helpEventInputSchema.parse({
          sessionId: attempt.sessionId,
          questionId: attempt.questionId,
          pass: 2,
          action: "why_wrong",
          level: HELP_ACTION_LEVEL.why_wrong,
          contentText: [likelyThinking, whyItFails, checkNextTime].join("\n\n"),
          provider: written.provider,
          model: written.model,
          promptVersion: written.promptVersion,
          latencyMs: written.latencyMs,
        });
        await database
          .insert(helpEvents)
          .values({ ...event, userId, questionRevisionId: attempt.questionRevisionId });
      }
    }
    const [row] = await database
      .update(answerExplanations)
      .set(written)
      .where(myClaim(claimed))
      .returning();
    if (!row) throw conflict("This explanation was written elsewhere. Try again.");
    return row;
  });
}

/** The stored row as the student sees it. A passage that has since gone is no longer cited. */
async function present(db: Database, userId: string, row: Row): Promise<Explanation> {
  const cited: CitationSegment[] = [];
  for (const id of row.sourceSegmentIds) {
    try {
      cited.push(await getOwnedSegment(db, userId, id));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
  }
  const content = row.content!;
  return {
    id: row.id,
    attemptId: row.attemptId,
    likelyThinking: content.likelyThinking,
    whyItFails: content.whyItFails,
    checkNextTime: content.checkNextTime,
    citations: toCitations(cited),
    sourceSupported: content.sourceSupported && cited.length > 0,
    ...(content.uncertainty ? { uncertainty: content.uncertainty } : {}),
    helpful: row.helpful,
  };
}

// ---------------------------------------------------------------- entry points

export async function explainAnswer(
  db: Database,
  request: Request,
  attemptId: string,
): Promise<Explanation> {
  const user = await requireUser(request);
  const subject = await resolveSubject(db, user.id, attemptId);
  const stored = await rowFor(db, attemptId, subject.disclosure);
  // Asking again is free: no model, no quota, the same text, even with AI since turned off.
  if (stored?.content) return present(db, user.id, stored);

  const { provider } = await requireAi(request);
  const { row, mine } = await claim(db, subject);
  if (!mine) return present(db, user.id, row);
  try {
    const written = await generate(db, subject, provider);
    return present(db, user.id, await save(db, subject, row, written));
  } catch (error) {
    await db.delete(answerExplanations).where(myClaim(row));
    if (error instanceof ApiError) throw error;
    console.error("explanation failed", error instanceof Error ? error.name : "unknown");
    throw new AiUnavailable();
  }
}

export async function rateExplanation(
  db: Database,
  userId: string,
  attemptId: string,
  input: ExplanationFeedback,
): Promise<void> {
  const [row] = await db
    .update(answerExplanations)
    .set({ helpful: input.helpful })
    .where(
      and(
        eq(answerExplanations.id, input.explanationId),
        eq(answerExplanations.attemptId, attemptId),
        eq(answerExplanations.userId, userId),
      ),
    )
    .returning({ id: answerExplanations.id });
  if (!row) throw notFound("Explanation not found");
}
