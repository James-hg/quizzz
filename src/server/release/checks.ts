import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { RUNNABLE_LANGUAGES } from "@/lib/runner/types";
import { NO_ANSWER_KIND, PLAY_BLOCKING_EVIDENCE } from "@/lib/playability";
import type { Database } from "@/server/db";
import { questionRevisions, questions } from "@/server/db/schema";

/**
 * Approved write-code exercises whose reference solution was never run against the tests. Saving
 * refuses these, so they date from before their language could run; sessions leave them out until
 * they are saved again. Any row is a release blocker. It reads only ids.
 */
export async function uncheckedWriteCode(db: Database): Promise<{ questionId: string }[]> {
  return db
    .select({ questionId: questions.id })
    .from(questions)
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(
      and(
        eq(questions.status, "active"),
        eq(questionRevisions.type, "write_code"),
        notInArray(questionRevisions.evidenceStatus, [...PLAY_BLOCKING_EVIDENCE]),
        sql`${questionRevisions.answerKey}->>'kind' <> ${NO_ANSWER_KIND}`,
        inArray(sql`${questionRevisions.exercise}->>'language'`, [...RUNNABLE_LANGUAGES]),
        sql`${questionRevisions.exercise}->'referenceChecked'->>'at' is null`,
      ),
    );
}
