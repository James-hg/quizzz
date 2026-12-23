import "server-only";
import { asc, eq, max, sql } from "drizzle-orm";
import type { Database } from "@/server/db";
import { questions } from "@/server/db/schema";

/** A set's questions in order. Older sets can repeat a position, so there is a fixed tie-break. */
export const questionOrder = [
  asc(questions.position),
  asc(questions.createdAt),
  asc(questions.id),
] as const;

/**
 * Holds a set's question order until the transaction ends. Everything that adds or moves questions
 * takes it, so two requests cannot read the same last position. Take it before locking any
 * question row: a reorder holds it while it updates those rows.
 */
export async function lockQuestionOrder(tx: Database, setId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`order:${setId}`}, 0))`);
}

/** The position after the set's last question. Only meaningful inside a transaction. */
export async function nextPosition(tx: Database, setId: string): Promise<number> {
  await lockQuestionOrder(tx, setId);
  const [last] = await tx
    .select({ p: max(questions.position) })
    .from(questions)
    .where(eq(questions.questionSetId, setId));
  return (last?.p ?? -1) + 1;
}
