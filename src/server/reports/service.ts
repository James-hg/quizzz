import "server-only";
import { and, asc, eq, isNull, inArray } from "drizzle-orm";
import { PLAY_BLOCKING_EVIDENCE } from "@/lib/playability";
import type { ReportReason } from "@/lib/schemas";
import { assertOwnsCourse, assertOwnsQuestion } from "@/server/auth/ownership";
import type { Database } from "@/server/db";
import {
  attempts,
  contentReports,
  questionRevisions,
  questionSets,
  questions,
  studySessions,
} from "@/server/db/schema";
import { conflict, notFound } from "@/server/http/errors";

/**
 * Takes the question out of practice until the report is resolved. Answers already given stay.
 * In a session that is still running, an unanswered question is dropped from it.
 */
export async function reportQuestion(
  db: Database,
  userId: string,
  questionId: string,
  input: { reason: ReportReason; details: string },
) {
  const question = await assertOwnsQuestion(db, userId, questionId);
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const [open] = await database
      .select()
      .from(contentReports)
      .where(and(eq(contentReports.questionId, questionId), eq(contentReports.status, "open")))
      .for("update");
    // Reporting again while it is open changes nothing.
    if (open) return { report: open, created: false };

    const [report] = await database
      .insert(contentReports)
      .values({
        userId,
        questionId,
        questionRevisionId: question.currentRevisionId!,
        reason: input.reason,
        details: input.details,
        previousStatus: question.status,
      })
      .returning();
    await database
      .update(questions)
      .set({ status: "reported" })
      .where(eq(questions.id, questionId));
    await dropFromLiveSessions(database, userId, questionId);
    return { report: report!, created: true };
  });
}

async function dropFromLiveSessions(db: Database, userId: string, questionId: string) {
  const live = await db
    .select()
    .from(studySessions)
    .where(
      and(eq(studySessions.userId, userId), inArray(studySessions.state, ["active", "paused"])),
    )
    .for("update");
  for (const session of live) {
    if (!session.revisionIds[questionId]) continue;
    const answered = await db
      .select({ pass: attempts.pass })
      .from(attempts)
      .where(and(eq(attempts.sessionId, session.id), eq(attempts.questionId, questionId)));
    // Already answered: it stays on record, only the retry is withdrawn.
    const retryOrder = answered.some((a) => a.pass === 2)
      ? session.retryOrder
      : session.retryOrder.filter((id) => id !== questionId);
    const revisionIds = { ...session.revisionIds };
    if (answered.length === 0) delete revisionIds[questionId];
    await db
      .update(studySessions)
      .set({ revisionIds, retryOrder })
      .where(eq(studySessions.id, session.id));
  }
}

/**
 * The owner's decision. `fixed` needs the question to have been edited since the report;
 * `dismiss` puts it back as it was.
 */
export async function resolveReport(
  db: Database,
  userId: string,
  reportId: string,
  action: "fixed" | "dismiss",
  now: Date = new Date(),
) {
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const [report] = await database
      .select()
      .from(contentReports)
      .where(and(eq(contentReports.id, reportId), eq(contentReports.userId, userId)))
      .for("update");
    if (!report) throw notFound("Report not found");
    if (report.status !== "open") return report;

    const [current] = await database
      .select({
        revisionId: questions.currentRevisionId,
        evidenceStatus: questionRevisions.evidenceStatus,
      })
      .from(questions)
      .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
      .where(eq(questions.id, report.questionId));
    if (action === "fixed" && current!.revisionId === report.questionRevisionId) {
      throw conflict("Edit the question first, or dismiss the report.", "not_changed");
    }
    // A question that still may not be practised comes back excluded rather than active.
    const blocked = (PLAY_BLOCKING_EVIDENCE as readonly string[]).includes(current!.evidenceStatus);
    const restored = action === "dismiss" ? report.previousStatus : "active";
    await database
      .update(questions)
      .set({ status: blocked ? "excluded" : restored })
      .where(eq(questions.id, report.questionId));
    const [row] = await database
      .update(contentReports)
      .set({ status: action === "fixed" ? "fixed" : "dismissed", resolvedAt: now })
      .where(eq(contentReports.id, reportId))
      .returning();
    return row!;
  });
}

/** Open reports of a course, for the review page. */
export async function openReports(db: Database, userId: string, courseId: string) {
  await assertOwnsCourse(db, userId, courseId);
  const rows = await db
    .select({
      id: contentReports.id,
      questionId: contentReports.questionId,
      reason: contentReports.reason,
      details: contentReports.details,
      reportedRevisionId: contentReports.questionRevisionId,
      currentRevisionId: questions.currentRevisionId,
      prompt: questionRevisions.prompt,
      setId: questionSets.id,
      setTitle: questionSets.title,
    })
    .from(contentReports)
    .innerJoin(questions, eq(contentReports.questionId, questions.id))
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .where(
      and(
        eq(contentReports.userId, userId),
        eq(contentReports.status, "open"),
        eq(questionSets.courseId, courseId),
        isNull(questionSets.archivedAt),
      ),
    )
    .orderBy(asc(contentReports.createdAt));
  return rows.map(({ reportedRevisionId, currentRevisionId, ...r }) => ({
    ...r,
    edited: reportedRevisionId !== currentRevisionId,
  }));
}
export type OpenReport = Awaited<ReturnType<typeof openReports>>[number];
