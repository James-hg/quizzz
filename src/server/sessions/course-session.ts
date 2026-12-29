import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { CourseSessionInput, SessionItemMeta } from "@/lib/schemas";
import { assertOwnsCourse } from "@/server/auth/ownership";
import { assertOwnsTopic } from "@/server/concepts/service";
import { archivedError } from "@/server/content/archive";
import type { Database } from "@/server/db";
import { studySessions } from "@/server/db/schema";
import { conflict } from "@/server/http/errors";
import { markChecked, recentlyShown } from "@/server/lessons/service";
import { planSession, type Plan } from "@/server/planner";
import { planMixed, type Limitation } from "@/server/planner/mixed";
import {
  courseCounts,
  loadPastExams,
  loadPlanningData,
  loadTopicData,
} from "@/server/planner/queries";
import { buildSessionView } from "./view";

const isUniqueViolation = (error: unknown) =>
  (error as { cause?: { code?: string } }).cause?.code === "23505";

type CourseMode = CourseSessionInput["mode"];

async function findLiveCourseSession(
  db: Database,
  userId: string,
  courseId: string,
  mode: CourseMode,
) {
  const [row] = await db
    .select()
    .from(studySessions)
    .where(
      and(
        eq(studySessions.userId, userId),
        eq(studySessions.courseId, courseId),
        eq(studySessions.mode, mode),
        isNull(studySessions.questionSetId),
        inArray(studySessions.state, ["active", "paused"]),
      ),
    );
  return row;
}

type View = Awaited<ReturnType<typeof buildSessionView>>;
type Started = { created: boolean; session: View; plan?: Plan };

/** The questions one kind of course session asks, and what is pinned with them. */
async function planFor(
  db: Database,
  userId: string,
  input: CourseSessionInput,
  now: Date,
): Promise<{ plan: Plan; meta: SessionItemMeta; policyVersion: string } | Limitation> {
  const data = await loadPlanningData(db, userId, input.courseId, now);
  const budget = {
    budgetMinutes: input.timeBudgetMinutes,
    estimatedSecondsPerItem: data.secondsPerItem,
    params: data.params,
  };
  const { policyVersion } = data;

  if (input.mode === "mixed") {
    const topics = await loadTopicData(db, userId, input.courseId, data.candidates);
    const plan = planMixed({ ...topics, ...budget });
    if ("limitation" in plan) return plan;
    return { plan, meta: plan.meta, policyVersion };
  }

  let { candidates } = data;
  if (input.mode === "learn") {
    const topics = await loadTopicData(db, userId, input.courseId, candidates);
    candidates = topics.candidates.filter((c) => c.topicIds?.includes(input.topicId));
    // Answering something whose answer was just shown says little, so it waits if others exist.
    const shown = await recentlyShown(db, userId, new Date(now.getTime() - 86_400_000));
    const fresh = candidates.filter((c) => !shown.has(c.questionId));
    if (fresh.length) candidates = fresh;
  }
  const plan = planSession({
    candidates,
    mode: input.mode === "exam" ? "exam" : "review",
    ...budget,
    ...(input.mode === "exam"
      ? { pastExams: await loadPastExams(db, userId, input.courseId), seed: randomUUID() }
      : {}),
  });
  if (input.mode === "learn") {
    plan.reasons.unshift("Focused practice: every question is on the one topic you picked.");
  }
  return { plan, meta: {}, policyVersion };
}

/**
 * Starts a planned session over a course, or resumes the one already running. The questions,
 * their order and their revisions are fixed now, so a resumed session never changes what it asks
 * or how long it is allowed to take. Review, mixed and focused practice retry wrong answers once;
 * exam withholds results until it ends. None of this can be overridden by the client. Mixed
 * practice answers with a limitation, and creates nothing, when the course cannot support it.
 */
export async function startOrResumeCourseSession(
  db: Database,
  userId: string,
  input: CourseSessionInput & { mode: "review" | "exam" },
  now?: Date,
): Promise<Started>;
export async function startOrResumeCourseSession(
  db: Database,
  userId: string,
  input: CourseSessionInput,
  now?: Date,
): Promise<Started | Limitation>;
export async function startOrResumeCourseSession(
  db: Database,
  userId: string,
  input: CourseSessionInput,
  now: Date = new Date(),
): Promise<Started | Limitation> {
  const course = await assertOwnsCourse(db, userId, input.courseId);
  const focus = input.mode === "learn" ? input.topicId : null;
  if (focus) await assertOwnsTopic(db, userId, input.courseId, focus);

  // Practising the topic is the later check a lesson on it asked for.
  if (focus) await markChecked(db, userId, focus, now);

  const existing = await findLiveCourseSession(db, userId, input.courseId, input.mode);
  if (existing && existing.focusConceptId === focus) {
    return { created: false, session: await buildSessionView(db, existing, now) };
  }

  // A running session can still be finished; an archived course starts no new one.
  if (course.archivedAt) throw archivedError("course");

  const planned = await planFor(db, userId, input, now);
  if ("limitation" in planned) return planned;
  const { plan, meta, policyVersion } = planned;
  if (plan.items.length === 0) {
    // The counts say why: nothing to practise, or everything waiting for review.
    throw conflict("This course has no questions that can be practiced.", "no_playable_questions", {
      ...(await courseCounts(db, userId, input.courseId)),
    });
  }

  try {
    const row = await db.transaction(async (tx) => {
      // Focused practice on another topic: the old one ends, its answers stay.
      if (existing) {
        await tx
          .update(studySessions)
          .set({ state: "abandoned", activeStartedAt: null, completedAt: now })
          .where(eq(studySessions.id, existing.id));
      }
      const [inserted] = await tx
        .insert(studySessions)
        .values({
          userId,
          courseId: input.courseId,
          questionSetId: null,
          mode: input.mode,
          state: "active",
          timeBudgetMinutes: input.timeBudgetMinutes,
          revealMode: input.mode === "exam" ? "end" : "requeue",
          itemOrder: plan.items.map((i) => i.questionId),
          revisionIds: Object.fromEntries(plan.items.map((i) => [i.questionId, i.revisionId])),
          itemMeta: meta,
          focusConceptId: focus,
          policyVersion,
          startedAt: now,
          activeStartedAt: now,
        })
        .returning();
      return inserted!;
    });
    return { created: true, session: await buildSessionView(db, row, now), plan };
  } catch (error) {
    // Another request created the live session first; return that one.
    if (!isUniqueViolation(error)) throw error;
    const raced = await findLiveCourseSession(db, userId, input.courseId, input.mode);
    if (!raced) throw error;
    return { created: false, session: await buildSessionView(db, raced, now) };
  }
}
