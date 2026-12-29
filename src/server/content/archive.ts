import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { assertOwnsCourse, assertOwnsQuestionSet } from "@/server/auth/ownership";
import type { Database } from "@/server/db";
import { courses, questionSets, studySessions } from "@/server/db/schema";
import { conflict } from "@/server/http/errors";

/**
 * Putting courses and question sets away. Archiving only sets a date: questions, answers, review
 * schedules and share codes stay as they are, so restoring brings everything back. An archived
 * course puts all of its sets away, whether or not they are archived themselves.
 *
 * Away means: not on the home page, "Today" or in lists, no new sessions, and no new students on
 * a share link. A session already running can still be finished.
 */

export async function setCourseArchived(
  db: Database,
  userId: string,
  courseId: string,
  archived: boolean,
  now: Date = new Date(),
): Promise<void> {
  const course = await assertOwnsCourse(db, userId, courseId);
  // Archiving twice keeps the first date.
  if (Boolean(course.archivedAt) === archived) return;
  await db
    .update(courses)
    .set({ archivedAt: archived ? now : null })
    .where(eq(courses.id, courseId));
}

export async function setQuestionSetArchived(
  db: Database,
  userId: string,
  setId: string,
  archived: boolean,
  now: Date = new Date(),
): Promise<void> {
  const set = await assertOwnsQuestionSet(db, userId, setId);
  if (Boolean(set.archivedAt) === archived) return;
  await db
    .update(questionSets)
    .set({ archivedAt: archived ? now : null })
    .where(eq(questionSets.id, setId));
}

/** True if the set is archived itself or belongs to an archived course. */
export async function isSetArchived(db: Database, setId: string): Promise<boolean> {
  const [row] = await db
    .select({ set: questionSets.archivedAt, course: courses.archivedAt })
    .from(questionSets)
    .innerJoin(courses, eq(questionSets.courseId, courses.id))
    .where(eq(questionSets.id, setId));
  return Boolean(row?.set ?? row?.course);
}

export const archivedError = (what: "course" | "set") =>
  conflict(
    `This ${what === "course" ? "course" : "question set"} is archived. Restore it first.`,
    "archived",
  );

export type RunningSession = { sessionId: string; path: string; label: string };

const MODE_LABELS = {
  quiz: "Practice",
  review: "Review",
  mixed: "Mixed practice",
  exam: "Practice exam",
  learn: "Focused practice",
} as const;

/** Active or paused sessions of these courses, or of these sets, so they can be finished. */
async function running(db: Database, userId: string, courseIds: string[], setIds: string[]) {
  if (courseIds.length === 0 && setIds.length === 0) return [];
  const rows = await db
    .select({
      id: studySessions.id,
      courseId: studySessions.courseId,
      questionSetId: studySessions.questionSetId,
      mode: studySessions.mode,
      setTitle: questionSets.title,
    })
    .from(studySessions)
    .leftJoin(questionSets, eq(studySessions.questionSetId, questionSets.id))
    .where(
      and(
        eq(studySessions.userId, userId),
        inArray(studySessions.state, ["active", "paused"]),
        or(
          inArray(studySessions.courseId, courseIds),
          inArray(studySessions.questionSetId, setIds),
        ),
      ),
    )
    .orderBy(desc(studySessions.startedAt));
  return rows.map((r) => ({
    courseId: r.courseId,
    questionSetId: r.questionSetId,
    sessionId: r.id,
    path: r.questionSetId ? `/question-sets/${r.questionSetId}/play/${r.id}` : `/sessions/${r.id}`,
    label: r.setTitle ? `${MODE_LABELS[r.mode]}: ${r.setTitle}` : MODE_LABELS[r.mode],
  }));
}

/**
 * Everything the user put away, newest first. A set archived on its own is listed even when its
 * course is archived too: the course page does not show it.
 */
export async function listArchived(db: Database, userId: string) {
  const archivedCourses = await db
    .select({ id: courses.id, title: courses.title, archivedAt: courses.archivedAt })
    .from(courses)
    .where(and(eq(courses.ownerId, userId), isNotNull(courses.archivedAt)))
    .orderBy(desc(courses.archivedAt), asc(courses.title));
  const archivedSets = await db
    .select({
      id: questionSets.id,
      title: questionSets.title,
      courseId: courses.id,
      courseTitle: courses.title,
      courseArchivedAt: courses.archivedAt,
      archivedAt: questionSets.archivedAt,
    })
    .from(questionSets)
    .innerJoin(courses, eq(questionSets.courseId, courses.id))
    .where(and(eq(questionSets.ownerId, userId), isNotNull(questionSets.archivedAt)))
    .orderBy(desc(questionSets.archivedAt), asc(questionSets.title));

  const sessions = await running(
    db,
    userId,
    archivedCourses.map((c) => c.id),
    archivedSets.map((s) => s.id),
  );
  return {
    courses: archivedCourses.map((c) => ({
      ...c,
      running: sessions.filter((r) => r.courseId === c.id),
    })),
    sets: archivedSets.map((s) => ({
      ...s,
      running: sessions.filter((r) => r.questionSetId === s.id),
    })),
  };
}

/** How many things the "Archived" page holds. */
export async function countArchived(db: Database, userId: string): Promise<number> {
  const found = await listArchived(db, userId);
  return found.courses.length + found.sets.length;
}
