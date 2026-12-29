import "server-only";
import { eq, inArray } from "drizzle-orm";
import { playExtras, shownOptions } from "@/lib/exercise-types";
import type { SessionItemMeta } from "@/lib/schemas";
import type { QuestionImageView } from "@/lib/images";
import { loadImagesForRevisions } from "@/server/images/service";
import { mistakeForAttempt } from "@/server/feedback/mistake";
import { notesForAttempt } from "@/server/feedback/notes";
import { revealAnswer } from "@/server/grading";
import { disclosureFor, isEnded, type Disclosure, type Pass } from "./reveal";
import type { Database } from "@/server/db";
import { parseRevisionJson } from "@/server/db/repositories/questions";
import { attempts, courses, questionRevisions, studySessions } from "@/server/db/schema";

export type SessionRow = typeof studySessions.$inferSelect;
type AttemptRow = typeof attempts.$inferSelect;
type RevisionRow = typeof questionRevisions.$inferSelect;

/** Whole seconds the session has been running, including the current active stretch. */
export function elapsedSecondsAt(session: SessionRow, now: Date): number {
  if (session.state === "active" && session.activeStartedAt) {
    const running = Math.round((now.getTime() - session.activeStartedAt.getTime()) / 1000);
    return session.elapsedSeconds + Math.max(0, running);
  }
  return session.elapsedSeconds;
}

type AnswerOutcome = "correct" | "incorrect" | "uncertain";

/**
 * The result shown to the student after they have submitted, limited to what `disclosure`
 * allows. Built only from an attempt; the answer key is read only for a `full` disclosure.
 */
export function resultOf(
  attempt: AttemptRow,
  revision: RevisionRow,
  disclosure: Disclosure = "full",
  /** Mixed practice only: the contrast this question belongs to. */
  meta?: SessionItemMeta[string],
) {
  const base = {
    attemptId: attempt.id,
    pass: attempt.pass as Pass,
    response: attempt.response,
    submittedAt: attempt.submittedAt,
    // "self" when the student's own browser ran the code: practice evidence, never scored.
    checkedBy: attempt.checkedBy,
  };
  if (disclosure === "none") return { ...base, disclosure } as const;
  // What a person wrote about this very answer. Held back while it would give a retry away.
  const notes = notesForAttempt(revision, attempt, disclosure);
  const verdict = {
    ...base,
    ...(notes.length ? { notes } : {}),
    outcome: attempt.gradingOutcome as AnswerOutcome,
    isCorrect: attempt.isCorrect,
    // What was wrong. While a retry is pending: positions and counts only.
    mistake: mistakeForAttempt(revision, attempt, disclosure),
    // Only after answering: which topic it was, the clue that tells the two apart, and whether
    // the student's pick (when asked) was that one.
    ...(meta
      ? {
          contrast: {
            topics: meta.topics,
            clue: meta.clue,
            conceptId: meta.conceptId,
            chosenConceptId: attempt.chosenConceptId,
            methodCorrect: attempt.chosenConceptId
              ? attempt.chosenConceptId === meta.conceptId
              : null,
          },
        }
      : {}),
  };
  if (disclosure === "verdict") return { ...verdict, disclosure } as const;
  return {
    ...verdict,
    correctAnswer: revealAnswer(revision.answerKey),
    explanation: revision.explanation,
    disclosure,
  } as const;
}

/**
 * What the student may see of a question before answering: no key, no explanation. The only
 * thing derived from the key is how many blanks a fill-in question has, which the form needs.
 */
export function questionForPlay(
  revision: RevisionRow,
  questionId: string,
  image: QuestionImageView | null,
  /** Identifies the session item, so a per-session order (choices, lines) is stable on reload. */
  seed: string,
) {
  return {
    questionId,
    revisionNumber: revision.revisionNumber,
    type: revision.type,
    prompt: revision.prompt,
    codeSnippet: revision.codeSnippet,
    // Images are part of the question, not of the answer, so they are shown before submitting.
    image,
    options: shownOptions(revision, seed),
    // Whatever else the type needs before answering (e.g. how many blanks). Never the answer.
    ...playExtras(revision, { seed }),
  };
}

/** What fixes a session item's shuffled orders: the same item always looks the same. */
export const itemSeed = (sessionId: string, questionId: string, pass: Pass) =>
  `${sessionId}:${questionId}:${pass}`;

export type SessionItem =
  | { questionId: string; position: number; pass: Pass; status: "pending" }
  | { questionId: string; position: number; pass: Pass; status: "removed" }
  | {
      questionId: string;
      position: number;
      pass: Pass;
      status: "answered";
      result: ReturnType<typeof resultOf>;
      /** The question as asked, included once the session has ended so results can be reviewed. */
      question?: ReturnType<typeof questionForPlay>;
    };

/** The questions a session asks, in order: every question once, then the retries (requeue). */
export function sessionSlots(session: Pick<SessionRow, "itemOrder" | "retryOrder">) {
  return [
    ...session.itemOrder.map((questionId) => ({ questionId, pass: 1 as Pass })),
    ...session.retryOrder.map((questionId) => ({ questionId, pass: 2 as Pass })),
  ];
}

export async function loadAttempts(db: Database, sessionId: string) {
  return db.select().from(attempts).where(eq(attempts.sessionId, sessionId));
}

export async function loadPinnedRevisions(db: Database, session: SessionRow) {
  const ids = Object.values(session.revisionIds);
  if (ids.length === 0) return new Map<string, RevisionRow>();
  const rows = await db.select().from(questionRevisions).where(inArray(questionRevisions.id, ids));
  return new Map(rows.map((r) => [r.id, parseRevisionJson(r)]));
}

/** Index of the first item that still needs an answer, or the item count when none do. */
export function firstPendingIndex(items: { status: string }[]): number {
  const index = items.findIndex((item) => item.status === "pending");
  return index === -1 ? items.length : index;
}

export async function buildSessionView(db: Database, session: SessionRow, now: Date) {
  const [sessionAttempts, revisions, [course]] = await Promise.all([
    loadAttempts(db, session.id),
    loadPinnedRevisions(db, session),
    // The course language, so code is highlighted as the course's language.
    db.select({ language: courses.language }).from(courses).where(eq(courses.id, session.courseId)),
  ]);
  const attemptAt = new Map(sessionAttempts.map((a) => [`${a.questionId}:${a.pass}`, a]));
  const ended = isEnded(session.state);

  // After the session, the results review shows every question again, pictures included.
  const reviewImages = await loadImagesForRevisions(
    db,
    ended ? [...revisions.values()].map((r) => r.id) : [],
  );

  const items: SessionItem[] = sessionSlots(session).map(({ questionId, pass }, position) => {
    const attempt = attemptAt.get(`${questionId}:${pass}`);
    const revision = revisions.get(session.revisionIds[questionId] ?? "");
    if (attempt && revision) {
      const disclosure = disclosureFor({
        mode: session.revealMode,
        sessionEnded: ended,
        pass,
        outcome: attempt.gradingOutcome,
        retryAnswered: attemptAt.has(`${questionId}:2`),
      });
      return {
        questionId,
        position,
        pass,
        status: "answered",
        result: resultOf(attempt, revision, disclosure, session.itemMeta[questionId]),
        ...(ended
          ? {
              question: questionForPlay(
                revision,
                questionId,
                reviewImages.get(revision.id) ?? null,
                itemSeed(session.id, questionId, pass),
              ),
            }
          : {}),
      };
    }
    if (!revision) return { questionId, position, pass, status: "removed" };
    return { questionId, position, pass, status: "pending" };
  });

  const currentIndex = firstPendingIndex(items);
  const pending = items[currentIndex];
  const currentRevision =
    pending && session.state !== "completed"
      ? revisions.get(session.revisionIds[pending.questionId] ?? "")
      : undefined;

  const currentImages = currentRevision
    ? await loadImagesForRevisions(db, [currentRevision.id])
    : new Map<string, QuestionImageView>();

  const pendingMeta = pending ? session.itemMeta[pending.questionId] : undefined;

  return {
    id: session.id,
    questionSetId: session.questionSetId,
    courseId: session.courseId,
    language: course?.language ?? null,
    mode: session.mode,
    revealMode: session.revealMode,
    // Mixed practice: the topics the student can switch to focused practice on. A list, never
    // attached to a question.
    focusTopics: [
      ...new Map(
        Object.values(session.itemMeta).flatMap((m) => m.topics.map((t) => [t.conceptId, t])),
      ).values(),
    ].sort((a, b) => (a.name < b.name ? -1 : 1)),
    timeBudgetMinutes: session.timeBudgetMinutes,
    state: session.state,
    startedAt: session.startedAt,
    completedAt: session.completedAt,
    elapsedSeconds: elapsedSecondsAt(session, now),
    currentIndex,
    progress: {
      total: items.length,
      answered: items.filter((i) => i.status === "answered").length,
      removed: items.filter((i) => i.status === "removed").length,
      retries: session.retryOrder.length,
    },
    items,
    current:
      pending && currentRevision
        ? {
            ...questionForPlay(
              currentRevision,
              pending.questionId,
              currentImages.get(currentRevision.id) ?? null,
              itemSeed(session.id, pending.questionId, pending.pass),
            ),
            pass: pending.pass,
            // The two topics to choose from, without saying which one applies.
            ...(pendingMeta?.askMethod && pending.pass === 1
              ? { methodChoice: { options: pendingMeta.topics } }
              : {}),
          }
        : null,
  };
}

export type SessionView = Awaited<ReturnType<typeof buildSessionView>>;
