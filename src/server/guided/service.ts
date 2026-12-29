import "server-only";
import { and, desc, eq, inArray, isNull, notInArray, or } from "drizzle-orm";
import { PLAY_BLOCKING_EVIDENCE } from "@/lib/playability";
import { assertOwnsCourse, assertOwnsQuestion } from "@/server/auth/ownership";
import type { Database } from "@/server/db";
import {
  attempts,
  conceptEvidence,
  concepts,
  guidedActivities,
  helpEvents,
  questionConcepts,
  questionRevisions,
  questionSets,
  questions,
  stepAttempts,
  studySessions,
  workedSolutions,
  solutionSteps,
  type CompletedStep,
} from "@/server/db/schema";
import { gradeStep, matchCompleted, type Path } from "@/server/grading/steps";
import { conflict, forbidden, notFound } from "@/server/http/errors";
import { recentlyShown } from "@/server/lessons/service";
import { usableSolutions } from "@/server/solutions/service";
import { nextLevel, startLevel } from "./policy";

type ActivityRow = typeof guidedActivities.$inferSelect;

/**
 * Questions of the course that are playable now, with the topics each is tagged with. Archived
 * sets are left out, except `keepSetId`: the set the student is working in can still help them.
 */
async function courseQuestions(db: Database, userId: string, courseId: string, keepSetId?: string) {
  const rows = await db
    .select({
      id: questions.id,
      setId: questions.questionSetId,
      revisionId: questions.currentRevisionId,
      type: questionRevisions.type,
    })
    .from(questions)
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(
      and(
        eq(questionSets.courseId, courseId),
        eq(questionSets.ownerId, userId),
        keepSetId
          ? or(isNull(questionSets.archivedAt), eq(questionSets.id, keepSetId))
          : isNull(questionSets.archivedAt),
        eq(questions.status, "active"),
        notInArray(questionRevisions.evidenceStatus, [...PLAY_BLOCKING_EVIDENCE]),
      ),
    );
  const links = rows.length
    ? await db
        .select({ questionId: questionConcepts.questionId, conceptId: questionConcepts.conceptId })
        .from(questionConcepts)
        .innerJoin(concepts, eq(questionConcepts.conceptId, concepts.id))
        .where(
          and(
            inArray(
              questionConcepts.questionId,
              rows.map((r) => r.id),
            ),
            eq(questionConcepts.approved, true),
            eq(concepts.approved, true),
          ),
        )
    : [];
  return rows.map((r) => ({
    ...r,
    topics: links.filter((l) => l.questionId === r.id).map((l) => l.conceptId),
  }));
}

type CourseQuestion = Awaited<ReturnType<typeof courseQuestions>>[number];

/** Same topic first; without topics on either, the same question set. */
const related = (a: CourseQuestion, b: CourseQuestion) =>
  a.topics.some((t) => b.topics.includes(t)) || a.setId === b.setId;
const closeness = (a: CourseQuestion, b: CourseQuestion) =>
  Number(a.topics.some((t) => b.topics.includes(t)));

/**
 * Questions that still await an answer in one of the student's live sessions. Showing their
 * solution now would give the answer away. A live practice exam blocks guided examples entirely.
 */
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
    throw forbidden(
      "Worked examples are off while a practice exam is running.",
      "help_disabled_in_exam",
    );
  }
  const pending = new Set<string>();
  for (const session of live) {
    const answered = await db
      .select({ questionId: attempts.questionId, pass: attempts.pass })
      .from(attempts)
      .where(eq(attempts.sessionId, session.id));
    const done = new Set(answered.map((a) => `${a.questionId}:${a.pass}`));
    for (const id of session.itemOrder) if (!done.has(`${id}:1`)) pending.add(id);
    for (const id of session.retryOrder) if (!done.has(`${id}:2`)) pending.add(id);
  }
  return pending;
}

/**
 * Looking at a similar example while the question is still unanswered is help with it, so the
 * answer that follows must not count as independent.
 */
async function recordAsHelp(db: Database, userId: string, courseId: string, questionId: string) {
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
  for (const session of live) {
    const revisionId = session.revisionIds[questionId];
    if (!revisionId) continue;
    const answered = await db
      .select({ pass: attempts.pass })
      .from(attempts)
      .where(and(eq(attempts.sessionId, session.id), eq(attempts.questionId, questionId)));
    const passes = [
      ...(session.itemOrder.includes(questionId) ? [1] : []),
      ...(session.retryOrder.includes(questionId) ? [2] : []),
    ];
    const open = passes.find((p) => !answered.some((a) => a.pass === p));
    if (!open) continue;
    await db.insert(helpEvents).values({
      userId,
      sessionId: session.id,
      questionId,
      questionRevisionId: revisionId,
      pass: open,
      action: "similar_example",
      level: "partial_example",
      contentText: "Opened a worked example of a similar question.",
    });
  }
}

async function courseOf(db: Database, questionId: string) {
  const [row] = await db
    .select({ courseId: questionSets.courseId })
    .from(questions)
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .where(eq(questions.id, questionId));
  return row!.courseId;
}

const toPath = (s: {
  id: string;
  steps: { code: string; alternatives: string[]; dependsOn: number[] }[];
}): Path => ({ id: s.id, steps: s.steps });

/** Latest finished example on the same topics: what the next one's support is based on. */
async function levelFor(
  db: Database,
  userId: string,
  example: CourseQuestion,
  pool: CourseQuestion[],
  steps: number,
) {
  const similar = pool.filter((q) => q.id === example.id || closeness(q, example)).map((q) => q.id);
  const [last] = await db
    .select()
    .from(guidedActivities)
    .where(
      and(
        eq(guidedActivities.userId, userId),
        eq(guidedActivities.status, "completed"),
        inArray(guidedActivities.questionId, similar),
      ),
    )
    .orderBy(desc(guidedActivities.updatedAt))
    .limit(1);
  if (last) {
    const revealed = last.completed.filter((c) => c.by === "revealed").length;
    return nextLevel({ level: last.level, misses: last.misses, revealed }, steps);
  }
  const evidence = example.topics.length
    ? await db
        .select({ n: conceptEvidence.independentCorrect })
        .from(conceptEvidence)
        .where(
          and(
            eq(conceptEvidence.userId, userId),
            inArray(conceptEvidence.conceptId, example.topics),
          ),
        )
    : [];
  return startLevel(Math.max(0, ...evidence.map((e) => e.n)), steps);
}

export type GuidedStart =
  { available: true; activity: GuidedView } | { available: false; reason: string };

const NO_EXAMPLE =
  "There is no worked example for a question like this yet. Add a worked solution to one of them.";

/**
 * Starts (or resumes) a guided example for a question the student is stuck on. The example is a
 * similar question with a reviewed solution; the question itself only when nothing else fits and
 * it is not waiting for an answer.
 */
export async function startGuided(
  db: Database,
  userId: string,
  questionId: string,
): Promise<GuidedStart> {
  const asked = await assertOwnsQuestion(db, userId, questionId);
  const courseId = await courseOf(db, questionId);
  const pool = await courseQuestions(db, userId, courseId, asked.questionSetId);
  const pending = await pendingQuestions(db, userId, courseId);
  const source = pool.find((q) => q.id === questionId);
  if (!source) return { available: false, reason: NO_EXAMPLE };

  const candidates = pool.filter((q) => related(q, source) && !pending.has(q.id));
  const solutions = await usableSolutions(
    db,
    candidates.map((q) => q.id),
  );
  const solved = new Set(solutions.map((s) => s.questionId));
  const example = candidates
    .filter((q) => solved.has(q.id))
    .sort(
      (a, b) =>
        Number(a.id === questionId) - Number(b.id === questionId) ||
        closeness(b, source) - closeness(a, source) ||
        (a.id < b.id ? -1 : 1),
    )[0];
  if (!example) return { available: false, reason: NO_EXAMPLE };
  await recordAsHelp(db, userId, courseId, questionId);

  const [running] = await db
    .select()
    .from(guidedActivities)
    .where(
      and(
        eq(guidedActivities.userId, userId),
        eq(guidedActivities.questionId, example.id),
        eq(guidedActivities.status, "active"),
      ),
    );
  if (running) return { available: true, activity: await viewOf(db, running) };

  const solution = solutions.find((s) => s.questionId === example.id)!;
  const steps = solution.steps.length;
  const level = await levelFor(db, userId, example, pool, steps);
  const [row] = await db
    .insert(guidedActivities)
    .values({
      userId,
      courseId,
      questionId: example.id,
      sourceQuestionId: questionId,
      solutionId: solution.id,
      level,
      completed: solution.steps
        .slice(0, steps - level)
        .map((s) => ({ code: s.code, by: "shown" as const })),
    })
    .returning();
  return { available: true, activity: await viewOf(db, row!) };
}

/** The solution being followed, even if it has been superseded since the activity started. */
async function stepsOf(db: Database, solutionId: string) {
  const [solution] = await db
    .select()
    .from(workedSolutions)
    .where(eq(workedSolutions.id, solutionId));
  const steps = await db
    .select()
    .from(solutionSteps)
    .where(eq(solutionSteps.solutionId, solutionId))
    .orderBy(solutionSteps.ordinal);
  return { solution: solution!, steps };
}

/**
 * What the student sees. A step's code and explanation are sent only once it is shown, answered
 * or revealed; blank steps carry only the instruction (the plan).
 */
async function viewOf(db: Database, activity: ActivityRow) {
  const { solution, steps } = await stepsOf(db, activity.solutionId);
  const [revision] = await db
    .select({
      prompt: questionRevisions.prompt,
      codeSnippet: questionRevisions.codeSnippet,
    })
    .from(questions)
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(eq(questions.id, activity.questionId));
  const done =
    matchCompleted(
      toPath({ id: solution.id, steps }),
      activity.completed.map((c) => c.code),
    ) ?? [];
  const by = new Map<number, CompletedStep["by"]>(
    done.map((stepIndex, i) => [stepIndex, activity.completed[i]!.by]),
  );
  return {
    id: activity.id,
    questionId: activity.questionId,
    courseId: activity.courseId,
    prompt: revision?.prompt ?? "",
    codeSnippet: revision?.codeSnippet ?? null,
    methodLabel: solution.methodLabel,
    level: activity.level,
    kind: activity.level === 0 ? ("worked_example" as const) : ("faded_example" as const),
    status: activity.status,
    misses: activity.misses,
    canFade:
      activity.status === "active" &&
      activity.level < steps.length &&
      activity.completed.every((c) => c.by === "shown"),
    remaining: steps.length - done.length,
    steps: steps.map((s, i) => {
      const state: CompletedStep["by"] | "blank" = by.get(i) ?? "blank";
      return {
        instruction: s.instruction,
        state,
        code: state === "blank" ? null : s.code,
        explanation: state === "blank" ? null : s.explanation,
      };
    }),
  };
}
export type GuidedView = Awaited<ReturnType<typeof viewOf>>;

async function ownedActivity(db: Database, userId: string, activityId: string, lock = false) {
  const query = db
    .select()
    .from(guidedActivities)
    .where(and(eq(guidedActivities.id, activityId), eq(guidedActivities.userId, userId)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw notFound("Activity not found");
  return row;
}

export async function getGuided(db: Database, userId: string, activityId: string) {
  return viewOf(db, await ownedActivity(db, userId, activityId));
}

const changes = (values: Partial<ActivityRow>, now: Date) => ({ ...values, updatedAt: now });

/** Grades the next step. Safe to retry: the same key returns the same verdict and adds nothing. */
export async function answerStep(
  db: Database,
  userId: string,
  activityId: string,
  input: { answer: string; idempotencyKey: string },
  now: Date = new Date(),
) {
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const activity = await ownedActivity(database, userId, activityId, true);
    const [existing] = await database
      .select()
      .from(stepAttempts)
      .where(
        and(eq(stepAttempts.userId, userId), eq(stepAttempts.idempotencyKey, input.idempotencyKey)),
      );
    if (existing) {
      if (existing.activityId !== activityId) {
        throw conflict(
          "That idempotency key was already used elsewhere.",
          "idempotency_key_reused",
        );
      }
      return { matched: existing.matched, activity: await viewOf(database, activity) };
    }
    if (activity.status !== "active") throw conflict("This example is finished.", "activity_done");
    await pendingQuestions(database, userId, activity.courseId);

    const followed = await stepsOf(database, activity.solutionId);
    const others = await usableSolutions(database, [activity.questionId]);
    const paths = [
      toPath({ id: activity.solutionId, steps: followed.steps }),
      ...others.filter((s) => s.id !== activity.solutionId).map(toPath),
    ];
    const completed = activity.completed.map((c) => c.code);
    const verdict = gradeStep({
      paths,
      pathId: activity.solutionId,
      completed,
      answer: input.answer,
    });

    await database.insert(stepAttempts).values({
      activityId,
      userId,
      answer: input.answer,
      matched: verdict.matched,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
    });
    let update: Partial<ActivityRow> = { misses: activity.misses + 1 };
    if (verdict.matched) {
      const path = paths.find((p) => p.id === verdict.pathId)!;
      const next: CompletedStep[] = [
        ...activity.completed,
        { code: path.steps[verdict.stepIndex]!.code, by: "answered" },
      ];
      update = {
        solutionId: verdict.pathId,
        completed: next,
        status: next.length >= path.steps.length ? "completed" : "active",
      };
    }
    const [row] = await database
      .update(guidedActivities)
      .set(changes(update, now))
      .where(eq(guidedActivities.id, activityId))
      .returning();
    return { matched: verdict.matched, activity: await viewOf(database, row!) };
  });
}

/**
 * The student changes how much support they get: `reveal` shows the next step; `fade` leaves one
 * more step blank (before answering anything); `finish` closes an example that was only read.
 */
export async function supportGuided(
  db: Database,
  userId: string,
  activityId: string,
  action: "reveal" | "fade" | "finish",
  now: Date = new Date(),
) {
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const activity = await ownedActivity(database, userId, activityId, true);
    if (activity.status !== "active") return viewOf(database, activity);
    const { steps } = await stepsOf(database, activity.solutionId);
    const done =
      matchCompleted(
        toPath({ id: activity.solutionId, steps }),
        activity.completed.map((c) => c.code),
      ) ?? [];

    let update: Partial<ActivityRow>;
    if (action === "finish") {
      if (done.length < steps.length) {
        throw conflict("Some steps are still blank.", "steps_remaining");
      }
      update = { status: "completed" };
    } else if (action === "reveal") {
      const next = steps.findIndex(
        (s, i) => !done.includes(i) && s.dependsOn.every((d) => done.includes(d)),
      );
      if (next === -1) return viewOf(database, activity);
      const completed: CompletedStep[] = [
        ...activity.completed,
        { code: steps[next]!.code, by: "revealed" },
      ];
      update = { completed, status: completed.length >= steps.length ? "completed" : "active" };
    } else {
      if (activity.level >= steps.length || activity.completed.some((c) => c.by !== "shown")) {
        throw conflict("Steps can only be hidden before you answer.", "cannot_fade");
      }
      update = { level: activity.level + 1, completed: activity.completed.slice(0, -1) };
    }
    const [row] = await database
      .update(guidedActivities)
      .set(changes(update, now))
      .where(eq(guidedActivities.id, activityId))
      .returning();
    return viewOf(database, row!);
  });
}

/**
 * After an example: a different, related question to try with no support, as an ordinary scored
 * session of one question. If there is none, that is said; the example is never asked again.
 */
export async function followUpQuestion(db: Database, userId: string, activityId: string) {
  const activity = await ownedActivity(db, userId, activityId);
  if (activity.status !== "completed") {
    throw conflict("Finish the example first.", "activity_active");
  }
  // A follow-up is a new session, and an archived course gets none.
  const course = await assertOwnsCourse(db, userId, activity.courseId);
  if (course.archivedAt) return null;
  const pool = await courseQuestions(db, userId, activity.courseId);
  const pending = await pendingQuestions(db, userId, activity.courseId);
  const example = pool.find((q) => q.id === activity.questionId);
  if (!example) return null;
  // "On your own" means a question whose answer was not just shown.
  const shown = await recentlyShown(db, userId, new Date(Date.now() - 86_400_000));
  const candidates = pool.filter(
    (q) =>
      related(q, example) &&
      q.id !== activity.questionId &&
      q.id !== activity.sourceQuestionId &&
      !pending.has(q.id) &&
      !shown.has(q.id) &&
      q.type !== "write_code",
  );
  if (candidates.length === 0) return null;
  const answered = await db
    .select({ questionId: attempts.questionId, at: attempts.submittedAt })
    .from(attempts)
    .where(
      and(
        eq(attempts.userId, userId),
        inArray(
          attempts.questionId,
          candidates.map((c) => c.id),
        ),
      ),
    );
  const lastAt = (id: string) =>
    Math.max(0, ...answered.filter((a) => a.questionId === id).map((a) => a.at.getTime()));
  return candidates.sort(
    (a, b) =>
      closeness(b, example) - closeness(a, example) ||
      lastAt(a.id) - lastAt(b.id) ||
      (a.id < b.id ? -1 : 1),
  )[0]!;
}

/** Starts the independent follow-up as a focused session of that one question. */
export async function startFollowUp(
  db: Database,
  userId: string,
  activityId: string,
  now: Date = new Date(),
) {
  const activity = await ownedActivity(db, userId, activityId);
  const question = await followUpQuestion(db, userId, activityId);
  if (!question) return null;
  return db.transaction(async (tx) => {
    // One live focused session per course: an older one ends, keeping its answers.
    await tx
      .update(studySessions)
      .set({ state: "abandoned", activeStartedAt: null, completedAt: now })
      .where(
        and(
          eq(studySessions.userId, userId),
          eq(studySessions.courseId, activity.courseId),
          eq(studySessions.mode, "learn"),
          isNull(studySessions.questionSetId),
          inArray(studySessions.state, ["active", "paused"]),
        ),
      );
    const [session] = await tx
      .insert(studySessions)
      .values({
        userId,
        courseId: activity.courseId,
        questionSetId: null,
        mode: "learn",
        state: "active",
        revealMode: "each",
        itemOrder: [question.id],
        revisionIds: { [question.id]: question.revisionId! },
        startedAt: now,
        activeStartedAt: now,
      })
      .returning({ id: studySessions.id });
    return { sessionId: session!.id };
  });
}
