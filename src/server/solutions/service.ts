import "server-only";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { SolutionInput } from "@/lib/schemas";
import { assertOwnsQuestion } from "@/server/auth/ownership";
import type { Database } from "@/server/db";
import {
  courses,
  questionRevisions,
  questionSets,
  questions,
  solutionSteps,
  sourceDocuments,
  sourceSegments,
  workedSolutions,
} from "@/server/db/schema";
import { conflict, notFound } from "@/server/http/errors";

type SolutionRow = typeof workedSolutions.$inferSelect;
type StepRow = typeof solutionSteps.$inferSelect;
export type Solution = SolutionRow & { steps: StepRow[] };

async function withSteps(db: Database, rows: SolutionRow[]): Promise<Solution[]> {
  if (rows.length === 0) return [];
  const steps = await db
    .select()
    .from(solutionSteps)
    .where(
      inArray(
        solutionSteps.solutionId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(solutionSteps.ordinal));
  return rows.map((r) => ({ ...r, steps: steps.filter((s) => s.solutionId === r.id) }));
}

/**
 * The solutions that may be used in activities: reviewed, and written for the question's current
 * revision. A solution of an earlier wording of the question is never used.
 */
export async function usableSolutions(db: Database, questionIds: readonly string[]) {
  if (questionIds.length === 0) return [];
  const rows = await db
    .select({ solution: workedSolutions, questionId: questions.id })
    .from(workedSolutions)
    .innerJoin(questions, eq(workedSolutions.questionRevisionId, questions.currentRevisionId))
    .where(
      and(
        inArray(questions.id, [...questionIds]),
        eq(workedSolutions.status, "human_reviewed"),
        eq(questions.status, "active"),
      ),
    )
    .orderBy(asc(workedSolutions.createdAt), asc(workedSolutions.id));
  const full = await withSteps(
    db,
    rows.map((r) => r.solution),
  );
  return full.map((s, i) => ({ ...s, questionId: rows[i]!.questionId }));
}

/** Every solution of a question except superseded ones, for its owner. */
export async function listSolutions(db: Database, userId: string, questionId: string) {
  const question = await assertOwnsQuestion(db, userId, questionId);
  const rows = await db
    .select({ solution: workedSolutions })
    .from(workedSolutions)
    .innerJoin(questionRevisions, eq(workedSolutions.questionRevisionId, questionRevisions.id))
    .where(
      and(eq(questionRevisions.questionId, questionId), ne(workedSolutions.status, "superseded")),
    )
    .orderBy(asc(workedSolutions.createdAt), asc(workedSolutions.id));
  const full = await withSteps(
    db,
    rows.map((r) => r.solution),
  );
  return full.map((s) => ({
    ...s,
    // Written for an earlier wording of the question: kept, but not used until saved again.
    current: s.questionRevisionId === question.currentRevisionId,
  }));
}

/** Source passages a step cites must be the owner's, in the question's course. */
async function assertOwnSegments(db: Database, userId: string, questionId: string, ids: string[]) {
  if (ids.length === 0) return;
  const [course] = await db
    .select({ id: courses.id })
    .from(questions)
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(courses, eq(questionSets.courseId, courses.id))
    .where(eq(questions.id, questionId));
  const found = await db
    .select({ id: sourceSegments.id })
    .from(sourceSegments)
    .innerJoin(sourceDocuments, eq(sourceSegments.sourceDocumentId, sourceDocuments.id))
    .where(
      and(
        inArray(sourceSegments.id, ids),
        eq(sourceDocuments.ownerId, userId),
        eq(sourceDocuments.courseId, course!.id),
      ),
    );
  if (found.length !== new Set(ids).size) throw notFound("Source passage not found");
}

async function insertSolution(
  db: Database,
  userId: string,
  revisionId: string,
  version: number,
  input: SolutionInput,
): Promise<Solution> {
  const [row] = await db
    .insert(workedSolutions)
    .values({
      questionRevisionId: revisionId,
      ownerId: userId,
      methodLabel: input.methodLabel,
      version,
      // Written by the owner and structurally checked, so it counts as reviewed.
      status: "human_reviewed",
      origin: "manual",
    })
    .returning();
  const steps = await db
    .insert(solutionSteps)
    .values(
      input.steps.map((s, ordinal) => ({
        solutionId: row!.id,
        ordinal,
        instruction: s.instruction,
        code: s.code,
        explanation: s.explanation,
        alternatives: s.alternatives,
        // Unless said otherwise, a step needs every step before it.
        dependsOn: s.dependsOn ?? Array.from({ length: ordinal }, (_, i) => i),
        sourceSegmentIds: s.sourceSegmentIds,
      })),
    )
    .returning();
  return { ...row!, steps: steps.sort((a, b) => a.ordinal - b.ordinal) };
}

export async function createSolution(
  db: Database,
  userId: string,
  questionId: string,
  input: SolutionInput,
) {
  const question = await assertOwnsQuestion(db, userId, questionId);
  if (!question.currentRevisionId) throw conflict("This question has no content.", "no_revision");
  await assertOwnSegments(
    db,
    userId,
    questionId,
    input.steps.flatMap((s) => s.sourceSegmentIds),
  );
  return db.transaction((tx) =>
    insertSolution(tx as unknown as Database, userId, question.currentRevisionId!, 1, input),
  );
}

async function ownedSolution(db: Database, userId: string, solutionId: string) {
  const [row] = await db
    .select({ solution: workedSolutions, questionId: questionRevisions.questionId })
    .from(workedSolutions)
    .innerJoin(questionRevisions, eq(workedSolutions.questionRevisionId, questionRevisions.id))
    .where(and(eq(workedSolutions.id, solutionId), eq(workedSolutions.ownerId, userId)));
  if (!row || row.solution.status === "superseded") throw notFound("Solution not found");
  await assertOwnsQuestion(db, userId, row.questionId);
  return row;
}

/** Saves an edit as a new version on the question's current revision; the old one is kept. */
export async function updateSolution(
  db: Database,
  userId: string,
  solutionId: string,
  input: SolutionInput,
) {
  const { solution, questionId } = await ownedSolution(db, userId, solutionId);
  const question = await assertOwnsQuestion(db, userId, questionId);
  await assertOwnSegments(
    db,
    userId,
    questionId,
    input.steps.flatMap((s) => s.sourceSegmentIds),
  );
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await database
      .update(workedSolutions)
      .set({ status: "superseded" })
      .where(eq(workedSolutions.id, solutionId));
    return insertSolution(
      database,
      userId,
      question.currentRevisionId!,
      solution.version + 1,
      input,
    );
  });
}

/** Stops using a solution. It is kept, because practice may already refer to it. */
export async function removeSolution(db: Database, userId: string, solutionId: string) {
  await ownedSolution(db, userId, solutionId);
  await db
    .update(workedSolutions)
    .set({ status: "superseded" })
    .where(eq(workedSolutions.id, solutionId));
}
