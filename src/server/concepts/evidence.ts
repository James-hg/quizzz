import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/server/db";
import { conceptEvidence, concepts, questionConcepts, type attempts } from "@/server/db/schema";

type AttemptRow = typeof attempts.$inferSelect;

/**
 * Adds one answer to the per-topic evidence of the topics its question is tagged with. Same rule
 * as the review schedule: only a first, scored, server-checked answer counts, so retries, practice
 * and self-checked code never do. A correct answer that used help is counted as assisted, apart
 * from independent. Only approved topics and links count. Runs in the answer's transaction.
 */
export async function recordConceptEvidence(db: Database, attempt: AttemptRow, now: Date) {
  if (
    attempt.pass !== 1 ||
    attempt.activityRole !== "scored" ||
    attempt.checkedBy !== "server" ||
    attempt.gradingOutcome !== "correct"
  ) {
    return;
  }
  const assisted = attempt.assistanceLevel !== "none";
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
        independentCorrect: assisted ? 0 : 1,
        assistedCorrect: assisted ? 1 : 0,
        lastAt: now,
      })
      .onConflictDoUpdate({
        target: [conceptEvidence.userId, conceptEvidence.conceptId],
        set: {
          independentCorrect: sql`${conceptEvidence.independentCorrect} + ${assisted ? 0 : 1}`,
          assistedCorrect: sql`${conceptEvidence.assistedCorrect} + ${assisted ? 1 : 0}`,
          lastAt: now,
        },
      });
  }
}
