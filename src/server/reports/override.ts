import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { OverrideInput } from "@/lib/schemas";
import type { Database } from "@/server/db";
import {
  attempts,
  conceptEvidence,
  concepts,
  gradingOverrides,
  questionConcepts,
  studySessions,
} from "@/server/db/schema";
import { conflict, notFound } from "@/server/http/errors";
import { rebuildSchedule } from "@/server/scheduler/repository";

type AttemptRow = typeof attempts.$inferSelect;

/**
 * Records that the student disputes a grade. The attempt is left as it was. The review schedule
 * and topic evidence are recalculated as though the new grade had been given. Not for practice
 * exams, which measure what was answered under exam conditions.
 */
export async function overrideGrade(
  db: Database,
  userId: string,
  attemptId: string,
  input: OverrideInput,
) {
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const [row] = await database
      .select({ attempt: attempts, mode: studySessions.mode, state: studySessions.state })
      .from(attempts)
      .innerJoin(studySessions, eq(attempts.sessionId, studySessions.id))
      .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId)))
      .for("update", { of: attempts });
    if (!row) throw notFound("Answer not found");
    if (row.mode === "exam") {
      throw conflict("Practice exam grades cannot be changed.", "override_not_allowed");
    }
    if (row.state === "active" || row.state === "paused") {
      throw conflict("Finish the session first.", "session_in_progress");
    }
    if (row.attempt.checkedBy !== "server") {
      throw conflict(
        "Self-checked code is not graded, so there is nothing to change.",
        "not_graded",
      );
    }

    const [existing] = await database
      .select()
      .from(gradingOverrides)
      .where(eq(gradingOverrides.attemptId, attemptId));
    if (existing) {
      // The same request again is not an error; a different one is.
      if (existing.outcome === input.outcome) return { override: existing, created: false };
      throw conflict("This answer's grade was already changed.", "already_overridden");
    }
    if (row.attempt.gradingOutcome === input.outcome) {
      throw conflict("That is already how it was graded.", "same_outcome");
    }

    const [override] = await database
      .insert(gradingOverrides)
      .values({ attemptId, userId, outcome: input.outcome, reason: input.reason })
      .returning();
    await rebuildSchedule(database, userId, row.attempt.questionId);
    await adjustTopicEvidence(database, row.attempt, input.outcome);
    return { override: override!, created: true };
  });
}

/** Moves the topic counters by the difference the new grade makes (see `recordConceptEvidence`). */
async function adjustTopicEvidence(db: Database, attempt: AttemptRow, outcome: string) {
  if (attempt.pass !== 1 || attempt.activityRole !== "scored") return;
  const delta = Number(outcome === "correct") - Number(attempt.gradingOutcome === "correct");
  if (delta === 0) return;
  const assisted = attempt.assistanceLevel !== "none";
  const independent = assisted ? 0 : delta;
  const helped = assisted ? delta : 0;

  const topics = await db
    .select({ conceptId: questionConcepts.conceptId })
    .from(questionConcepts)
    .innerJoin(concepts, eq(questionConcepts.conceptId, concepts.id))
    .where(
      and(
        eq(questionConcepts.questionId, attempt.questionId),
        eq(questionConcepts.approved, true),
        eq(concepts.approved, true),
      ),
    );
  for (const { conceptId } of topics) {
    await db
      .insert(conceptEvidence)
      .values({
        userId: attempt.userId,
        conceptId,
        independentCorrect: Math.max(0, independent),
        assistedCorrect: Math.max(0, helped),
        lastAt: attempt.submittedAt,
      })
      .onConflictDoUpdate({
        target: [conceptEvidence.userId, conceptEvidence.conceptId],
        set: {
          independentCorrect: sql`greatest(0, ${conceptEvidence.independentCorrect} + ${independent})`,
          assistedCorrect: sql`greatest(0, ${conceptEvidence.assistedCorrect} + ${helped})`,
        },
      });
  }
}
