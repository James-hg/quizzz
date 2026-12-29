import "server-only";
import { and, asc, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { emptyCounts, PLAY_BLOCKING_EVIDENCE, type PlayabilityCounts } from "@/lib/playability";
import { DEFAULT_POLICY_VERSION } from "@/lib/schemas";
import { assertOwnsCourse } from "@/server/auth/ownership";
import { playabilityBySet } from "@/server/content/playability";
import type { Database } from "@/server/db";
import { getSchedulerPolicy } from "@/server/db/repositories/scheduler";
import {
  attempts,
  conceptContrasts,
  concepts,
  questionConcepts,
  questionRevisions,
  questionSets,
  questions,
  reviewStates,
  studySessions,
  user,
} from "@/server/db/schema";
import { dueItems, effectiveDueAt, examIsUpcoming } from "@/server/scheduler/core";
import { localDate } from "@/server/scheduler/dates";
import { toSnapshot } from "@/server/scheduler/repository";
import {
  estimateSecondsPerItem,
  plannerParamsFor,
  type Candidate,
  type PlannerParams,
} from "./index";
import type { Contrast } from "./mixed";
import { questionOrder } from "@/server/content/positions";

export type PlanningData = {
  course: Awaited<ReturnType<typeof assertOwnsCourse>>;
  candidates: Candidate[];
  secondsPerItem: number;
  params: PlannerParams;
  policyVersion: string;
  /** Due today beyond the scheduler's daily cap: pushed to later days, not planned. */
  deferredDue: number;
  /** Plain-language notes about the exam date, shown with today's reasons. */
  examNotes: string[];
};

/** What the exam date means for reviews right now, in words the student can read. */
export function examNotes(
  examDate: string | null,
  items: { nextDueAt: Date | null; state: string; scheduledAt: Date | null }[],
  now: Date,
  tz: string,
): string[] {
  if (!examDate) return [];
  if (!examIsUpcoming(examDate, now, tz)) {
    return [
      `${
        localDate(now, tz) === examDate ? "Your exam date is today." : "Your exam date has passed."
      } Reviews are continuing on their normal schedule; update or clear the date in course settings.`,
    ];
  }
  const noDay = items.filter(
    (i) =>
      (i.state === "learning" || i.state === "reviewing") &&
      i.nextDueAt &&
      effectiveDueAt(i.nextDueAt, now, tz, examDate, i.scheduledAt) === null,
  ).length;
  return noDay > 0
    ? [
        `${noDay} ${noDay === 1 ? "question has" : "questions have"} no review day left before your exam on ${examDate}. ${
          noDay === 1 ? "It comes" : "They come"
        } back on the normal schedule if the date moves or is cleared.`,
      ]
    : [];
}

/** First-pass answers per completed session, needed before the student's own pace is trusted. */
const MIN_ANSWERS_FOR_PACE = 3;
const PACE_SESSIONS = 20;

/**
 * Seconds per answered question in the student's recent completed sessions: active time divided
 * by first-try answers. An average per session, not a per-question timer.
 */
export async function observedPaces(db: Database, userId: string): Promise<number[]> {
  const rows = await db
    .select({
      elapsed: studySessions.elapsedSeconds,
      answered: sql<number>`(count(*) filter (where ${attempts.pass} = 1))::int`,
    })
    .from(studySessions)
    .innerJoin(attempts, eq(attempts.sessionId, studySessions.id))
    .where(and(eq(studySessions.userId, userId), eq(studySessions.state, "completed")))
    .groupBy(studySessions.id)
    .orderBy(sql`${studySessions.completedAt} desc`)
    .limit(PACE_SESSIONS);
  return rows
    .filter((r) => r.answered >= MIN_ANSWERS_FOR_PACE && r.elapsed > 0)
    .map((r) => r.elapsed / r.answered);
}

/**
 * Everything the planner needs for one course: the playable questions (the same rule practice
 * uses), which of them the review scheduler says are due, how often each was answered, and the
 * student's pace. Only the owner's course is read.
 */
export async function loadPlanningData(
  db: Database,
  userId: string,
  courseId: string,
  now: Date,
  policyVersion: string = DEFAULT_POLICY_VERSION,
): Promise<PlanningData> {
  const course = await assertOwnsCourse(db, userId, courseId);
  const [owner] = await db
    .select({ timezone: user.timezone })
    .from(user)
    .where(eq(user.id, userId));

  // An archived course has nothing to plan. Its running sessions are already fixed.
  const found = await db
    .select({
      questionId: questions.id,
      revisionId: questions.currentRevisionId,
      questionSetId: questionSets.id,
      questionSetTitle: questionSets.title,
      position: questions.position,
    })
    .from(questions)
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(
      and(
        eq(questionSets.courseId, courseId),
        eq(questionSets.ownerId, userId),
        isNull(questionSets.archivedAt),
        eq(questions.status, "active"),
        notInArray(questionRevisions.evidenceStatus, [...PLAY_BLOCKING_EVIDENCE]),
        // Write-code results are self-checked practice: they are never scheduled, so a planned
        // review or practice exam has no use for them (they are practised from their question set).
        ne(questionRevisions.type, "write_code"),
      ),
    )
    .orderBy(asc(questionSets.title), ...questionOrder);
  const playable = course.archivedAt ? [] : found;
  const ids = playable.map((q) => q.questionId);

  const policy = await getSchedulerPolicy(db, policyVersion);
  if (!policy) throw new Error(`Unknown scheduler policy ${policyVersion}`);

  const states = ids.length
    ? await db
        .select()
        .from(reviewStates)
        .where(and(eq(reviewStates.userId, userId), inArray(reviewStates.questionId, ids)))
    : [];
  const due = dueItems(
    states.map((row) => ({
      ...toSnapshot(row),
      questionId: row.questionId,
      scheduledAt: row.updatedAt,
    })),
    now,
    owner?.timezone ?? "UTC",
    course.examDate,
    policy.config,
  );
  const dueById = new Map(due.today.map((d) => [d.questionId, d]));
  const stateById = new Map(states.map((row) => [row.questionId, row.state]));

  const stats = ids.length
    ? await db.execute<{ question_id: string; attempts: number; last_outcome: string }>(sql`
        select question_id,
               count(*)::int as attempts,
               (array_agg(grading_outcome::text order by submitted_at desc))[1] as last_outcome
        from attempts
        where user_id = ${userId}
          and pass = 1
          and activity_role = 'scored'
          and question_id in (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `,
          )})
        group by question_id`)
    : [];
  const statsById = new Map(Array.from(stats, (r) => [r.question_id, r]));

  const params = plannerParamsFor(policyVersion);
  const candidates: Candidate[] = playable.flatMap((q) => {
    if (!q.revisionId) return [];
    const item = dueById.get(q.questionId);
    const stat = statsById.get(q.questionId);
    return [
      {
        questionId: q.questionId,
        revisionId: q.revisionId,
        questionSetId: q.questionSetId,
        questionSetTitle: q.questionSetTitle,
        position: q.position,
        due: item
          ? {
              reason: item.reason,
              daysOverdue: item.daysOverdue,
              // The scheduler relearns items the student missed or needed help with.
              relearning: stateById.get(q.questionId) === "learning",
            }
          : null,
        scoredAttempts: stat?.attempts ?? 0,
        lastFirstTryMissed: stat?.last_outcome === "incorrect",
      },
    ];
  });

  return {
    course,
    candidates,
    secondsPerItem: estimateSecondsPerItem(await observedPaces(db, userId), params),
    params,
    policyVersion,
    deferredDue: due.deferred.length,
    examNotes: examNotes(
      course.examDate,
      states.map((row) => ({
        nextDueAt: row.nextDueAt,
        state: row.state,
        scheduledAt: row.updatedAt,
      })),
      now,
      owner?.timezone ?? "UTC",
    ),
  };
}

/**
 * The questions of each earlier practice exam of a course, oldest first, however the exam ended.
 * The next exam uses it to ask what has been asked least.
 */
export async function loadPastExams(
  db: Database,
  userId: string,
  courseId: string,
): Promise<string[][]> {
  await assertOwnsCourse(db, userId, courseId);
  const rows = await db
    .select({ itemOrder: studySessions.itemOrder })
    .from(studySessions)
    .where(
      and(
        eq(studySessions.userId, userId),
        eq(studySessions.courseId, courseId),
        eq(studySessions.mode, "exam"),
        isNull(studySessions.questionSetId),
      ),
    )
    .orderBy(asc(studySessions.startedAt), asc(studySessions.id));
  return rows.map((r) => r.itemOrder);
}

/** Per-reason counts across a whole course, for an honest "nothing to practise" answer. */
export async function courseCounts(
  db: Database,
  userId: string,
  courseId: string,
): Promise<PlayabilityCounts> {
  await assertOwnsCourse(db, userId, courseId);
  const sets = await db
    .select({ id: questionSets.id })
    .from(questionSets)
    .where(
      and(
        eq(questionSets.courseId, courseId),
        eq(questionSets.ownerId, userId),
        isNull(questionSets.archivedAt),
      ),
    );
  const bySet = await playabilityBySet(
    db,
    sets.map((s) => s.id),
  );
  const total = emptyCounts();
  for (const c of bySet.values()) {
    total.total += c.total;
    total.playable += c.playable;
    total.needsReview += c.needsReview;
    total.noAnswer += c.noAnswer;
    total.excluded += c.excluded;
  }
  return total;
}

/**
 * The topic side of planning: which accepted topics each candidate is tagged with, the accepted
 * contrasts of the course, and the topics the student has answered a question on. Suggestions
 * that are still waiting for approval count for nothing here.
 */
export async function loadTopicData(
  db: Database,
  userId: string,
  courseId: string,
  candidates: readonly Candidate[],
): Promise<{ candidates: Candidate[]; contrasts: Contrast[]; exposedTopics: Set<string> }> {
  await assertOwnsCourse(db, userId, courseId);
  const topics = await db
    .select({ id: concepts.id, name: concepts.name })
    .from(concepts)
    .where(and(eq(concepts.courseId, courseId), eq(concepts.ownerId, userId), concepts.approved));
  const names = new Map(topics.map((t) => [t.id, t.name]));
  const links = topics.length
    ? await db
        .select({ questionId: questionConcepts.questionId, conceptId: questionConcepts.conceptId })
        .from(questionConcepts)
        .where(
          and(inArray(questionConcepts.conceptId, [...names.keys()]), questionConcepts.approved),
        )
    : [];
  const contrasts = (
    await db
      .select()
      .from(conceptContrasts)
      .where(and(eq(conceptContrasts.courseId, courseId), conceptContrasts.approved))
  ).flatMap((c) => {
    const a = names.get(c.conceptAId);
    const b = names.get(c.conceptBId);
    return a && b
      ? [
          {
            id: c.id,
            a: { id: c.conceptAId, name: a },
            b: { id: c.conceptBId, name: b },
            clue: c.distinguishingClue,
          },
        ]
      : [];
  });
  // Exposure is any answer to a tagged question, including ones that cannot be planned now.
  const answered = names.size
    ? await db
        .selectDistinct({ conceptId: questionConcepts.conceptId })
        .from(questionConcepts)
        .innerJoin(
          attempts,
          and(eq(attempts.questionId, questionConcepts.questionId), eq(attempts.userId, userId)),
        )
        .where(
          and(inArray(questionConcepts.conceptId, [...names.keys()]), questionConcepts.approved),
        )
    : [];
  const byQuestion = new Map<string, string[]>();
  for (const l of links) {
    byQuestion.set(l.questionId, [...(byQuestion.get(l.questionId) ?? []), l.conceptId]);
  }
  return {
    candidates: candidates.map((c) => ({ ...c, topicIds: byQuestion.get(c.questionId) ?? [] })),
    contrasts,
    exposedTopics: new Set(answered.map((a) => a.conceptId)),
  };
}
