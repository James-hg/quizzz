import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { assistanceRank, type AssistanceLevel } from "@/lib/schemas";
import type { Database } from "@/server/db";
import { getSchedulerPolicy } from "@/server/db/repositories/scheduler";
import {
  attempts,
  courses,
  gradingOverrides,
  studySessions,
  guidedActivities,
  helpEvents,
  lessonPredictions,
  topicLessons,
  questionRevisions,
  questionSets,
  questions,
  reviewStates,
  user,
} from "@/server/db/schema";
import {
  applyAttempt,
  isSchedulable,
  NEW_REVIEW_STATE,
  type Applied,
  type ReviewSnapshot,
} from "./core";

type AttemptRow = typeof attempts.$inferSelect;

/** The strongest help a student asked for in one turn that no attempt has claimed yet. */
export async function pendingHelpForTurn(
  db: Database,
  turn: { sessionId: string; questionId: string; pass: number },
) {
  const rows = await db
    .select({ id: helpEvents.id, level: helpEvents.level })
    .from(helpEvents)
    .where(
      and(
        eq(helpEvents.sessionId, turn.sessionId),
        eq(helpEvents.questionId, turn.questionId),
        eq(helpEvents.pass, turn.pass),
        isNull(helpEvents.attemptId),
      ),
    );
  let strongest: AssistanceLevel = "none";
  for (const row of rows) {
    if (assistanceRank(row.level) > assistanceRank(strongest)) strongest = row.level;
  }
  return { ids: rows.map((r) => r.id), strongest };
}

/** Ties help recorded before the answer to the attempt it preceded. Done once, in the same transaction. */
export async function claimHelpEvents(db: Database, attemptId: string, ids: string[]) {
  if (ids.length === 0) return;
  await db.update(helpEvents).set({ attemptId }).where(inArray(helpEvents.id, ids));
}

export const toSnapshot = (row: typeof reviewStates.$inferSelect): ReviewSnapshot => ({
  state: row.state,
  stepIndex: row.stepIndex,
  nextDueAt: row.nextDueAt,
  lastIndependentSuccessAt: row.lastIndependentSuccessAt,
  delayedSuccessCount: row.delayedSuccessCount,
  distinctSuccessDays: row.distinctSuccessDays,
  lapses: row.lapses,
});

/**
 * Applies one stored attempt to the student's review schedule for that question. It must run in
 * the same transaction as the attempt's insertion, and only for a fresh attempt: the caller
 * returns early for an idempotent replay, so a retried submit can never apply twice.
 *
 * Questions that cannot be practised (no answer, excluded, reported, rejected or awaiting
 * review) are not scheduled. Returns null when nothing was scheduled.
 */
export async function applyScheduling(
  db: Database,
  attempt: AttemptRow,
  policyVersion: string,
  now: Date,
): Promise<Applied | null> {
  const [info] = await db
    .select({
      status: questions.status,
      evidenceStatus: questionRevisions.evidenceStatus,
      answerKind: sql<string>`${questionRevisions.answerKey}->>'kind'`,
      examDate: courses.examDate,
      timezone: user.timezone,
    })
    .from(questions)
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(courses, eq(questionSets.courseId, courses.id))
    .innerJoin(user, eq(user.id, attempt.userId))
    .where(eq(questions.id, attempt.questionId));
  if (!info || !isSchedulable(info)) return null;

  const policy = await getSchedulerPolicy(db, policyVersion);
  if (!policy) throw new Error(`Unknown scheduler policy ${policyVersion}`);

  await db
    .insert(reviewStates)
    .values({ userId: attempt.userId, questionId: attempt.questionId, policyVersion })
    .onConflictDoNothing();
  const [row] = await db
    .select()
    .from(reviewStates)
    .where(
      and(eq(reviewStates.userId, attempt.userId), eq(reviewStates.questionId, attempt.questionId)),
    )
    .for("update");
  const current = row ? toSnapshot(row) : NEW_REVIEW_STATE;

  // When the student last saw this question or help for it, before this attempt.
  const [lastAttempt] = await db
    .select({ at: attempts.submittedAt })
    .from(attempts)
    .where(
      and(
        eq(attempts.userId, attempt.userId),
        eq(attempts.questionId, attempt.questionId),
        ne(attempts.id, attempt.id),
      ),
    )
    .orderBy(desc(attempts.submittedAt))
    .limit(1);
  const [lastHelp] = await db
    .select({ at: helpEvents.createdAt })
    .from(helpEvents)
    .where(
      and(eq(helpEvents.userId, attempt.userId), eq(helpEvents.questionId, attempt.questionId)),
    )
    .orderBy(desc(helpEvents.createdAt))
    .limit(1);
  // A worked example of this question showed its solution, so it counts as seeing it too.
  const [lastExample] = await db
    .select({ at: guidedActivities.updatedAt })
    .from(guidedActivities)
    .where(
      and(
        eq(guidedActivities.userId, attempt.userId),
        eq(guidedActivities.questionId, attempt.questionId),
      ),
    )
    .orderBy(desc(guidedActivities.updatedAt))
    .limit(1);
  const [lastLesson] = await db
    .select({ at: lessonPredictions.resolvedAt })
    .from(lessonPredictions)
    .innerJoin(topicLessons, eq(lessonPredictions.lessonId, topicLessons.id))
    .where(
      and(
        eq(topicLessons.userId, attempt.userId),
        eq(lessonPredictions.questionId, attempt.questionId),
        isNotNull(lessonPredictions.resolvedAt),
      ),
    )
    .orderBy(desc(lessonPredictions.resolvedAt))
    .limit(1);
  const exposures = [lastAttempt?.at, lastHelp?.at, lastExample?.at, lastLesson?.at].filter(
    (d): d is Date => Boolean(d),
  );
  const lastExposureAt = exposures.length
    ? new Date(Math.max(...exposures.map((d) => d.getTime())))
    : null;

  const applied = applyAttempt(
    current,
    {
      outcome: attempt.gradingOutcome,
      pass: attempt.pass,
      activityRole: attempt.activityRole,
      assistance: attempt.assistanceLevel,
      lastExposureAt,
      scheduleSetAt: row?.updatedAt ?? null,
    },
    policy.config,
    now,
    info.timezone,
    info.examDate,
  );

  if (applied.changed) {
    await db
      .update(reviewStates)
      .set({
        ...applied.state,
        policyVersion,
        lastReason: applied.reason,
        lastAttemptId: attempt.id,
        updatedAt: now,
      })
      .where(
        and(
          eq(reviewStates.userId, attempt.userId),
          eq(reviewStates.questionId, attempt.questionId),
        ),
      );
  }
  return applied;
}

/**
 * Rebuilds one question's review schedule from its stored answers, applying any grading
 * override in place of the original grade. The same rule as for a new answer (`applyAttempt`),
 * so an override can never leave the schedule in a state answering could not produce.
 * Run it inside the transaction that records the override.
 */
export async function rebuildSchedule(db: Database, userId: string, questionId: string) {
  const [info] = await db
    .select({
      status: questions.status,
      evidenceStatus: questionRevisions.evidenceStatus,
      answerKind: sql<string>`${questionRevisions.answerKey}->>'kind'`,
      examDate: courses.examDate,
      timezone: user.timezone,
    })
    .from(questions)
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(courses, eq(questionSets.courseId, courses.id))
    .innerJoin(user, eq(user.id, userId))
    .where(eq(questions.id, questionId));
  if (!info || !isSchedulable(info)) return;

  const mine = and(eq(reviewStates.userId, userId), eq(reviewStates.questionId, questionId));
  const [current] = await db.select().from(reviewStates).where(mine).for("update");
  if (current?.state === "suspended") return;

  const history = await db
    .select({
      attempt: attempts,
      override: gradingOverrides.outcome,
      policyVersion: studySessions.policyVersion,
    })
    .from(attempts)
    .innerJoin(studySessions, eq(attempts.sessionId, studySessions.id))
    .leftJoin(gradingOverrides, eq(gradingOverrides.attemptId, attempts.id))
    .where(and(eq(attempts.userId, userId), eq(attempts.questionId, questionId)))
    .orderBy(asc(attempts.submittedAt), asc(attempts.pass));
  const seen = await exposuresOf(db, userId, questionId);

  let state: ReviewSnapshot = NEW_REVIEW_STATE;
  let last: { reason: string; attemptId: string; at: Date; policyVersion: string } | null = null;
  const earlier: Date[] = [];
  for (const { attempt, override, policyVersion } of history) {
    const policy = await getSchedulerPolicy(db, policyVersion);
    if (!policy) throw new Error(`Unknown scheduler policy ${policyVersion}`);
    const at = attempt.submittedAt;
    const before = [...earlier, ...seen.filter((d) => d <= at)];
    const applied = applyAttempt(
      state,
      {
        outcome: override ?? attempt.gradingOutcome,
        pass: attempt.pass,
        activityRole: attempt.activityRole,
        assistance: attempt.assistanceLevel,
        lastExposureAt: before.length
          ? new Date(Math.max(...before.map((d) => d.getTime())))
          : null,
        scheduleSetAt: last?.at ?? null,
      },
      policy.config,
      at,
      info.timezone,
      info.examDate,
    );
    earlier.push(at);
    if (applied.changed) {
      state = applied.state;
      last = { reason: applied.reason, attemptId: attempt.id, at, policyVersion };
    }
  }

  if (!last) {
    await db.delete(reviewStates).where(mine);
    return;
  }
  const values = {
    ...state,
    policyVersion: last.policyVersion,
    lastReason: last.reason,
    lastAttemptId: last.attemptId,
    updatedAt: last.at,
  };
  await db
    .insert(reviewStates)
    .values({ userId, questionId, ...values })
    .onConflictDoUpdate({
      target: [reviewStates.userId, reviewStates.questionId],
      set: values,
    });
}

/** Every time the student saw this question, its help or its solution, besides answering it. */
async function exposuresOf(db: Database, userId: string, questionId: string): Promise<Date[]> {
  const help = await db
    .select({ at: helpEvents.createdAt })
    .from(helpEvents)
    .where(and(eq(helpEvents.userId, userId), eq(helpEvents.questionId, questionId)));
  const examples = await db
    .select({ at: guidedActivities.createdAt })
    .from(guidedActivities)
    .where(and(eq(guidedActivities.userId, userId), eq(guidedActivities.questionId, questionId)));
  const lessons = await db
    .select({ at: lessonPredictions.resolvedAt })
    .from(lessonPredictions)
    .innerJoin(topicLessons, eq(lessonPredictions.lessonId, topicLessons.id))
    .where(and(eq(topicLessons.userId, userId), eq(lessonPredictions.questionId, questionId)));
  return [...help, ...examples, ...lessons].map((r) => r.at).filter((d): d is Date => d !== null);
}
