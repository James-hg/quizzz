import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, notInArray } from "drizzle-orm";
import { PLAY_BLOCKING_EVIDENCE } from "@/lib/playability";
import type { PredictionInput } from "@/lib/schemas";
import { DisabledProvider } from "@/server/ai/disabled";
import { getAiProvider } from "@/server/ai";
import { assertOwnsCourse } from "@/server/auth/ownership";
import { archivedError } from "@/server/content/archive";
import type { Database } from "@/server/db";
import { parseRevisionJson } from "@/server/db/repositories/questions";
import {
  attempts,
  concepts,
  courses,
  guidedActivities,
  lessonPredictions,
  questionConcepts,
  questionRevisions,
  questionSets,
  questionSourceLinks,
  questions,
  studySessions,
  topicLessons,
} from "@/server/db/schema";
import { gradeResponse, revealAnswer } from "@/server/grading";
import { conflict, forbidden, notFound } from "@/server/http/errors";
import { loadImagesForRevisions } from "@/server/images/service";
import { getOwnedSegment } from "@/server/retrieval/segments";
import { validateResponseShape } from "@/server/sessions/answers";
import { questionForPlay } from "@/server/sessions/view";

/** Product parameters, not claims about learning. */
export const MIN_PREDICTIONS = 2;
export const MAX_PREDICTIONS = 3;
export const CHECK_AFTER_DAYS = 2;

/** Types a prediction can be made for and then compared with the answer. */
const PREDICTABLE = [
  "mcq_single",
  "mcq_multi",
  "short_answer",
  "output_prediction",
  "fill_blank",
] as const;

async function ownedTopic(db: Database, userId: string, conceptId: string) {
  const [topic] = await db
    .select()
    .from(concepts)
    .where(and(eq(concepts.id, conceptId), eq(concepts.ownerId, userId)));
  if (!topic) throw notFound("Topic not found");
  return topic;
}

/** Playable, tagged questions of a topic that have a linked passage and are not waiting. */
async function candidatesFor(db: Database, userId: string, courseId: string, conceptId: string) {
  const rows = await db
    .select({ id: questions.id, revision: questionRevisions })
    .from(questionConcepts)
    .innerJoin(questions, eq(questionConcepts.questionId, questions.id))
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(
      and(
        eq(questionConcepts.conceptId, conceptId),
        eq(questionConcepts.approved, true),
        eq(questionSets.courseId, courseId),
        eq(questionSets.ownerId, userId),
        isNull(questionSets.archivedAt),
        eq(questions.status, "active"),
        notInArray(questionRevisions.evidenceStatus, [...PLAY_BLOCKING_EVIDENCE]),
        inArray(questionRevisions.type, [...PREDICTABLE]),
      ),
    )
    .orderBy(asc(questions.createdAt), asc(questions.id));
  if (rows.length === 0) return [];

  const links = await db
    .select({
      revisionId: questionSourceLinks.questionRevisionId,
      segmentId: questionSourceLinks.sourceSegmentId,
    })
    .from(questionSourceLinks)
    .where(
      inArray(
        questionSourceLinks.questionRevisionId,
        rows.map((r) => r.revision.id),
      ),
    );
  const pending = await pendingQuestions(db, userId, courseId);
  const answered = new Set(
    (
      await db
        .select({ id: attempts.questionId })
        .from(attempts)
        .where(
          and(
            eq(attempts.userId, userId),
            inArray(
              attempts.questionId,
              rows.map((r) => r.id),
            ),
          ),
        )
    ).map((a) => a.id),
  );
  return (
    rows
      .filter((r) => !pending.has(r.id))
      .map((r) => ({
        ...r,
        segmentIds: [
          ...new Set(links.filter((l) => l.revisionId === r.revision.id).map((l) => l.segmentId)),
        ],
      }))
      // A passage that addresses the question is required: otherwise nothing would resolve it.
      .filter((r) => r.segmentIds.length > 0)
      // Questions not met before first: a prediction is for something new.
      .sort((a, b) => Number(answered.has(a.id)) - Number(answered.has(b.id)))
  );
}

/** As in guided examples: nothing still waiting for an answer, and nothing during an exam. */
async function pendingQuestions(db: Database, userId: string, courseId: string) {
  const live = await db
    .select()
    .from(studySessions)
    .where(
      and(
        eq(studySessions.userId, userId),
        eq(studySessions.courseId, courseId),
        inArray(studySessions.state, ["active", "paused"]),
      ),
    );
  if (live.some((s) => s.mode === "exam")) {
    throw forbidden("Lessons are off while a practice exam is running.", "help_disabled_in_exam");
  }
  const pending = new Set<string>();
  for (const session of live) {
    const done = new Set(
      (
        await db
          .select({ questionId: attempts.questionId, pass: attempts.pass })
          .from(attempts)
          .where(eq(attempts.sessionId, session.id))
      ).map((a) => `${a.questionId}:${a.pass}`),
    );
    for (const id of session.itemOrder) if (!done.has(`${id}:1`)) pending.add(id);
    for (const id of session.retryOrder) if (!done.has(`${id}:2`)) pending.add(id);
  }
  return pending;
}

/**
 * Why a lesson cannot start, naming only what a student can do. A question gets a passage when an
 * imported file is published or the AI drafts it from one; nothing links a hand-written question.
 */
function unavailableReason(): string {
  const withAi =
    "Or import your notes, draft questions from them with AI, approve them and give them this topic.";
  return [
    `This topic needs at least ${MIN_PREDICTIONS} practice questions that came from your own files, so there is a passage to show. Questions written by hand have none.`,
    "Import a quiz (Word, Markdown, PDF or PowerPoint, with each right answer in bold), publish it and give its questions this topic on the Topics page.",
    ...(getAiProvider() instanceof DisabledProvider ? [] : [withAi]),
  ].join(" ");
}

export type LessonStart =
  { available: true; created: boolean; lesson: LessonView } | { available: false; reason: string };

/** Starts a lesson on a topic, or resumes the unfinished one. */
export async function startLesson(
  db: Database,
  userId: string,
  conceptId: string,
  now: Date = new Date(),
): Promise<LessonStart> {
  const topic = await ownedTopic(db, userId, conceptId);
  if (!topic.approved) throw conflict("Approve this topic first.", "topic_unapproved");
  const [running] = await db
    .select()
    .from(topicLessons)
    .where(
      and(
        eq(topicLessons.userId, userId),
        eq(topicLessons.conceptId, conceptId),
        isNull(topicLessons.completedAt),
      ),
    );
  if (running) {
    return { available: true, created: false, lesson: await viewOf(db, userId, running.id) };
  }

  const course = await assertOwnsCourse(db, userId, topic.courseId);
  if (course.archivedAt) throw archivedError("course");

  const chosen = (await candidatesFor(db, userId, topic.courseId, conceptId)).slice(
    0,
    MAX_PREDICTIONS,
  );
  if (chosen.length < MIN_PREDICTIONS) return { available: false, reason: unavailableReason() };

  const lessonId = await db.transaction(async (tx) => {
    const [lesson] = await tx
      .insert(topicLessons)
      .values({ userId, courseId: topic.courseId, conceptId, createdAt: now })
      .returning({ id: topicLessons.id });
    await tx.insert(lessonPredictions).values(
      chosen.map((c, ordinal) => ({
        lessonId: lesson!.id,
        ordinal,
        questionId: c.id,
        questionRevisionId: c.revision.id,
        segmentIds: c.segmentIds,
      })),
    );
    return lesson!.id;
  });
  return { available: true, created: true, lesson: await viewOf(db, userId, lessonId) };
}

async function ownedLesson(db: Database, userId: string, lessonId: string) {
  const [lesson] = await db
    .select()
    .from(topicLessons)
    .where(and(eq(topicLessons.id, lessonId), eq(topicLessons.userId, userId)));
  if (!lesson) throw notFound("Lesson not found");
  return lesson;
}

async function predictionRows(db: Database, lessonId: string) {
  return db
    .select({ prediction: lessonPredictions, revision: questionRevisions })
    .from(lessonPredictions)
    .innerJoin(questionRevisions, eq(lessonPredictions.questionRevisionId, questionRevisions.id))
    .where(eq(lessonPredictions.lessonId, lessonId))
    .orderBy(asc(lessonPredictions.ordinal));
}

type Phase = "predicting" | "learning" | "completed";

/**
 * The lesson as the student sees it. While predicting there are only the questions. The material
 * appears once every prediction is made or passed; an answer only for a prediction that has been
 * resolved.
 */
async function viewOf(db: Database, userId: string, lessonId: string) {
  const lesson = await ownedLesson(db, userId, lessonId);
  const rows = await predictionRows(db, lessonId);
  const [topic] = await db
    .select({ name: concepts.name, language: courses.language })
    .from(concepts)
    .innerJoin(courses, eq(concepts.courseId, courses.id))
    .where(eq(concepts.id, lesson.conceptId));
  const phase: Phase = lesson.completedAt
    ? "completed"
    : rows.every((r) => r.prediction.answer !== null)
      ? "learning"
      : "predicting";
  const images = await loadImagesForRevisions(
    db,
    rows.map((r) => r.revision.id),
  );
  const segmentIds = [...new Set(rows.flatMap((r) => r.prediction.segmentIds))];
  const material =
    phase === "predicting"
      ? []
      : (
          await Promise.all(
            // A passage whose document has since been deleted is simply not shown.
            segmentIds.map((id) => getOwnedSegment(db, userId, id).catch(() => null)),
          )
        ).filter((s) => s !== null);

  return {
    id: lesson.id,
    courseId: lesson.courseId,
    conceptId: lesson.conceptId,
    topic: topic?.name ?? "",
    language: topic?.language ?? null,
    phase,
    checkDueAt: lesson.checkDueAt,
    material,
    predictions: rows.map(({ prediction, revision }) => ({
      id: prediction.id,
      question: questionForPlay(
        parseRevisionJson(revision),
        prediction.questionId,
        images.get(revision.id) ?? null,
        prediction.id,
      ),
      answer: prediction.answer,
      response: prediction.response,
      resolution: prediction.resolvedAt ? resolutionOf(prediction, revision) : null,
    })),
  };
}
export type LessonView = Awaited<ReturnType<typeof viewOf>>;

type PredictionRow = typeof lessonPredictions.$inferSelect;
type RevisionRow = typeof questionRevisions.$inferSelect;

function resolutionOf(prediction: PredictionRow, revision: RevisionRow) {
  const parsed = parseRevisionJson(revision);
  return {
    correctAnswer: revealAnswer(parsed.answerKey),
    explanation: parsed.explanation,
    // For the student's own information only. Nothing records it as right or wrong.
    matched: prediction.response ? gradeResponse(parsed, prediction.response) : null,
  };
}

export async function getLesson(db: Database, userId: string, lessonId: string) {
  return viewOf(db, userId, lessonId);
}

async function ownedPrediction(db: Database, userId: string, lessonId: string, id: string) {
  const lesson = await ownedLesson(db, userId, lessonId);
  const [row] = await db
    .select({ prediction: lessonPredictions, revision: questionRevisions })
    .from(lessonPredictions)
    .innerJoin(questionRevisions, eq(lessonPredictions.questionRevisionId, questionRevisions.id))
    .where(and(eq(lessonPredictions.id, id), eq(lessonPredictions.lessonId, lessonId)));
  if (!row) throw notFound("Prediction not found");
  return { lesson, ...row };
}

/** Records a prediction, "I don't know yet", or a skip. It can be made once. */
export async function predict(
  db: Database,
  userId: string,
  lessonId: string,
  predictionId: string,
  input: PredictionInput,
) {
  const { revision } = await ownedPrediction(db, userId, lessonId, predictionId);
  if (input.answer === "predicted") {
    validateResponseShape(parseRevisionJson(revision), input.response);
  }
  await db
    .update(lessonPredictions)
    .set({
      answer: input.answer,
      response: input.answer === "predicted" ? input.response : null,
    })
    // Only while still open: a later or repeated request changes nothing.
    .where(and(eq(lessonPredictions.id, predictionId), isNull(lessonPredictions.answer)));
  return viewOf(db, userId, lessonId);
}

/** Shows the answer to one prediction, after all of them were made. */
export async function resolvePrediction(
  db: Database,
  userId: string,
  lessonId: string,
  predictionId: string,
  now: Date = new Date(),
) {
  await ownedPrediction(db, userId, lessonId, predictionId);
  const rows = await predictionRows(db, lessonId);
  if (rows.some((r) => r.prediction.answer === null)) {
    throw conflict("Make your predictions first.", "predictions_open");
  }
  await db
    .update(lessonPredictions)
    .set({ resolvedAt: now })
    .where(and(eq(lessonPredictions.id, predictionId), isNull(lessonPredictions.resolvedAt)));
  return viewOf(db, userId, lessonId);
}

/** Ends the lesson and schedules the later check. Every attempted prediction must be resolved. */
export async function completeLesson(
  db: Database,
  userId: string,
  lessonId: string,
  now: Date = new Date(),
) {
  const lesson = await ownedLesson(db, userId, lessonId);
  if (!lesson.completedAt) {
    const rows = await predictionRows(db, lessonId);
    const open = rows.some(
      (r) =>
        r.prediction.answer === null ||
        (r.prediction.answer !== "skipped" && !r.prediction.resolvedAt),
    );
    if (open) {
      throw conflict("Check each of your predictions before finishing.", "predictions_unresolved");
    }
    await db
      .update(topicLessons)
      .set({
        completedAt: now,
        checkDueAt: new Date(now.getTime() + CHECK_AFTER_DAYS * 86_400_000),
      })
      .where(eq(topicLessons.id, lessonId));
  }
  return viewOf(db, userId, lessonId);
}

/**
 * Topics to look at again, one per topic. A check counts as started once a lesson's `checkedAt`
 * is set, which starting focused practice on the topic does.
 */
export async function dueChecks(
  db: Database,
  userId: string,
  courseId: string,
  now: Date = new Date(),
) {
  await assertOwnsCourse(db, userId, courseId);
  const rows = await db
    .select({ conceptId: topicLessons.conceptId, topic: concepts.name })
    .from(topicLessons)
    .innerJoin(concepts, eq(topicLessons.conceptId, concepts.id))
    .where(
      and(
        eq(topicLessons.userId, userId),
        eq(topicLessons.courseId, courseId),
        isNotNull(topicLessons.checkDueAt),
        lte(topicLessons.checkDueAt, now),
        isNull(topicLessons.checkedAt),
      ),
    )
    .orderBy(desc(topicLessons.checkDueAt));
  return [...new Map(rows.map((r) => [r.conceptId, r])).values()];
}

export async function markChecked(
  db: Database,
  userId: string,
  conceptId: string,
  now: Date = new Date(),
) {
  await db
    .update(topicLessons)
    .set({ checkedAt: now })
    .where(
      and(
        eq(topicLessons.userId, userId),
        eq(topicLessons.conceptId, conceptId),
        isNull(topicLessons.checkedAt),
        lte(topicLessons.checkDueAt, now),
      ),
    );
}

/** Questions whose answer or solution was shown outside a scored turn since `since`. */
export async function recentlyShown(
  db: Database,
  userId: string,
  since: Date,
): Promise<Set<string>> {
  const resolved = await db
    .select({ id: lessonPredictions.questionId })
    .from(lessonPredictions)
    .innerJoin(topicLessons, eq(lessonPredictions.lessonId, topicLessons.id))
    .where(and(eq(topicLessons.userId, userId), gte(lessonPredictions.resolvedAt, since)));
  const examples = await db
    .select({ id: guidedActivities.questionId })
    .from(guidedActivities)
    .where(and(eq(guidedActivities.userId, userId), gte(guidedActivities.updatedAt, since)));
  return new Set([...resolved, ...examples].map((r) => r.id));
}
