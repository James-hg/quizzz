import "server-only";
import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import { EXERCISE_TYPES } from "@/lib/exercise-types";
import { PLAY_BLOCKING_EVIDENCE } from "@/lib/playability";
import { assertOwnsCourse } from "@/server/auth/ownership";
import type { Database } from "@/server/db";
import {
  attempts,
  concepts,
  gradingOverrides,
  questionConcepts,
  questionRevisions,
  questionSets,
  questions,
  user,
} from "@/server/db/schema";
import { localDate } from "@/server/scheduler/dates";
import { questionEvidence, summarize, type AttemptFact } from "./evidence";
import { questionOrder } from "@/server/content/positions";

const GENERATED = new Set(["ai_proposed", "ai_variant", "template_variant"]);

/**
 * A course's progress, computed from the attempts every time it is read, so a changed answer key
 * takes effect at once. Only questions that can be practised now are counted.
 */
export async function courseProgress(db: Database, userId: string, courseId: string) {
  await assertOwnsCourse(db, userId, courseId);
  const [owner] = await db.select({ tz: user.timezone }).from(user).where(eq(user.id, userId));
  const timezone = owner?.tz ?? "UTC";

  const active = await db
    .select({
      id: questions.id,
      setId: questionSets.id,
      setTitle: questionSets.title,
      setArchivedAt: questionSets.archivedAt,
      type: questionRevisions.type,
      origin: questionRevisions.origin,
      answerKey: questionRevisions.answerKey,
    })
    .from(questions)
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(
      and(
        eq(questionSets.courseId, courseId),
        eq(questionSets.ownerId, userId),
        eq(questions.status, "active"),
        notInArray(questionRevisions.evidenceStatus, [...PLAY_BLOCKING_EVIDENCE]),
      ),
    )
    .orderBy(asc(questionSets.createdAt), ...questionOrder);

  const ids = active.map((q) => q.id);
  const answered = ids.length
    ? await db
        .select({
          attempt: attempts,
          override: gradingOverrides.outcome,
          type: questionRevisions.type,
          answerKey: questionRevisions.answerKey,
        })
        .from(attempts)
        .innerJoin(questionRevisions, eq(attempts.questionRevisionId, questionRevisions.id))
        .leftJoin(gradingOverrides, eq(gradingOverrides.attemptId, attempts.id))
        .where(and(eq(attempts.userId, userId), inArray(attempts.questionId, ids)))
    : [];

  const evidence = new Map(
    active.map((q) => {
      const facts: AttemptFact[] = answered
        .filter((a) => a.attempt.questionId === q.id)
        .map(({ attempt, override, type, answerKey }) => ({
          pass: attempt.pass,
          outcome: override ?? attempt.gradingOutcome,
          role: attempt.activityRole,
          checker: attempt.checkedBy,
          assisted: attempt.assistanceLevel !== "none",
          day: localDate(attempt.submittedAt, timezone),
          at: attempt.submittedAt,
          current: type === q.type && isDeepStrictEqual(answerKey, q.answerKey),
        }));
      return [q.id, questionEvidence(facts)];
    }),
  );
  const summaryOf = (group: typeof active) => summarize(group.map((q) => evidence.get(q.id)!));

  const topics = await db
    .select({ id: concepts.id, name: concepts.name })
    .from(concepts)
    .where(
      and(
        eq(concepts.courseId, courseId),
        eq(concepts.ownerId, userId),
        eq(concepts.approved, true),
      ),
    )
    .orderBy(asc(concepts.name));
  const links = topics.length
    ? await db
        .select({ questionId: questionConcepts.questionId, conceptId: questionConcepts.conceptId })
        .from(questionConcepts)
        .where(
          and(
            eq(questionConcepts.approved, true),
            inArray(
              questionConcepts.conceptId,
              topics.map((t) => t.id),
            ),
          ),
        )
    : [];
  const tagged = new Set(links.map((l) => l.questionId));

  const types = [...new Set(active.map((q) => q.type))];
  const sets = new Map(active.map((q) => [q.setId, q.setTitle]));
  return {
    overall: summaryOf(active),
    original: active.filter((q) => !GENERATED.has(q.origin)).length,
    generated: active.filter((q) => GENERATED.has(q.origin)).length,
    topics: topics.map((t) => {
      const mine = new Set(links.filter((l) => l.conceptId === t.id).map((l) => l.questionId));
      return { id: t.id, name: t.name, ...summaryOf(active.filter((q) => mine.has(q.id))) };
    }),
    untagged: active.filter((q) => !tagged.has(q.id)).length,
    types: types.map((type) => ({
      type,
      label: EXERCISE_TYPES[type].label,
      ...summaryOf(active.filter((q) => q.type === type)),
    })),
    sets: [...sets].map(([id, title]) => ({
      id,
      title,
      archived: active.some((q) => q.setId === id && q.setArchivedAt !== null),
      ...summaryOf(active.filter((q) => q.setId === id)),
    })),
  };
}
export type CourseProgress = Awaited<ReturnType<typeof courseProgress>>;
