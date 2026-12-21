import "server-only";
import { randomInt } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import { contentToRevision, type QuestionContent } from "@/lib/schemas";
import {
  generateInstance,
  paramsKey,
  type Instance,
  type TemplateSpec,
} from "@/lib/variants/template";
import { assertOwnsQuestion } from "@/server/auth/ownership";
import { runContentChecks } from "@/server/content-checks/service";
import type { Database } from "@/server/db";
import { addRevision } from "@/server/db/repositories/questions";
import {
  generatedVariants,
  questionConcepts,
  questionRevisions,
  questions,
  variantTemplates,
} from "@/server/db/schema";
import { badRequest, conflict, notFound } from "@/server/http/errors";

export const MAX_VARIANTS_PER_REQUEST = 10;

const random = () => randomInt(0, 2 ** 31) / 2 ** 31;

async function parentOf(db: Database, userId: string, questionId: string) {
  const question = await assertOwnsQuestion(db, userId, questionId);
  const [revision] = await db
    .select({ prompt: questionRevisions.prompt })
    .from(questionRevisions)
    .where(eq(questionRevisions.id, question.currentRevisionId!));
  return { question, prompt: revision!.prompt };
}

async function templateOf(db: Database, questionId: string) {
  const [row] = await db
    .select()
    .from(variantTemplates)
    .where(eq(variantTemplates.questionId, questionId));
  return row;
}

export async function getTemplate(db: Database, userId: string, questionId: string) {
  await assertOwnsQuestion(db, userId, questionId);
  const template = await templateOf(db, questionId);
  const variants = await db
    .select({
      questionId: generatedVariants.questionId,
      params: generatedVariants.params,
      prompt: questionRevisions.prompt,
      status: questions.status,
      evidenceStatus: questionRevisions.evidenceStatus,
    })
    .from(generatedVariants)
    .innerJoin(questions, eq(generatedVariants.questionId, questions.id))
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(eq(generatedVariants.parentQuestionId, questionId))
    .orderBy(asc(generatedVariants.createdAt), asc(generatedVariants.id));
  return { template: template?.spec ?? null, variants };
}

/** Saves the template only if it can actually produce a checked instance. */
export async function saveTemplate(
  db: Database,
  userId: string,
  questionId: string,
  spec: TemplateSpec,
) {
  const { prompt } = await parentOf(db, userId, questionId);
  const trial = generateInstance(spec, { random, used: new Set(), parentPrompt: prompt });
  if (!trial.ok) {
    throw badRequest(
      `This template cannot make a valid question: ${trial.reason}.`,
      "bad_template",
    );
  }
  await db
    .insert(variantTemplates)
    .values({ questionId, ownerId: userId, spec })
    .onConflictDoUpdate({
      target: variantTemplates.questionId,
      set: { spec, updatedAt: new Date() },
    });
  return { template: spec, example: trial.instance };
}

export async function deleteTemplate(db: Database, userId: string, questionId: string) {
  await assertOwnsQuestion(db, userId, questionId);
  await db.delete(variantTemplates).where(eq(variantTemplates.questionId, questionId));
}

const OPTION_IDS = ["a", "b", "c", "d"] as const;

function contentFor(instance: Instance): QuestionContent {
  if (instance.distractors.length === 0) {
    return {
      type: "output_prediction",
      prompt: instance.prompt,
      accepted: [instance.answer],
      caseSensitive: true,
    };
  }
  // Sorted, so the position of the right answer depends only on the values.
  const texts = [instance.answer, ...instance.distractors].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
  return {
    type: "mcq_single",
    prompt: instance.prompt,
    options: texts.map((text, i) => ({ id: OPTION_IDS[i]!, text })),
    correctOptionIds: [OPTION_IDS[texts.indexOf(instance.answer)]!],
  };
}

/**
 * Makes new questions from the template, each with its own computed answer. They are excluded and
 * waiting for review, so none is practised until the owner approves it. Fewer than asked, with
 * the reason, when the template runs out of valid values.
 */
export async function generateVariants(
  db: Database,
  userId: string,
  questionId: string,
  count: number,
) {
  const { question, prompt } = await parentOf(db, userId, questionId);
  const template = await templateOf(db, questionId);
  if (!template) throw notFound("This question has no template");
  if (question.status !== "active") {
    throw conflict("The original question is excluded.", "parent_excluded");
  }

  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    // One generation at a time per template, so the same values are not used twice.
    await database
      .select({ id: variantTemplates.id })
      .from(variantTemplates)
      .where(eq(variantTemplates.id, template.id))
      .for("update");
    const used = new Set(
      (
        await database
          .select({ key: generatedVariants.paramsKey })
          .from(generatedVariants)
          .where(eq(generatedVariants.parentQuestionId, questionId))
      ).map((r) => r.key),
    );
    const links = await database
      .select()
      .from(questionConcepts)
      .where(eq(questionConcepts.questionId, questionId));
    const [last] = await database
      .select({ n: sql<number>`coalesce(max(${questions.position}), -1)` })
      .from(questions)
      .where(eq(questions.questionSetId, question.questionSetId));
    let position = (last?.n ?? -1) + 1;
    let created = 0;
    let withheld: string | null = null;

    for (; created < count; created++) {
      const next = generateInstance(template.spec, { random, used, parentPrompt: prompt });
      if (!next.ok) {
        withheld = next.reason;
        break;
      }
      const key = paramsKey(next.instance.params);
      used.add(key);
      const [made] = await database
        .insert(questions)
        .values({
          questionSetId: question.questionSetId,
          position: position++,
          status: "excluded",
        })
        .returning();
      const revision = await addRevision(database, made!.id, {
        ...contentToRevision(contentFor(next.instance)),
        origin: "template_variant",
        evidenceStatus: "needs_review",
        createdBy: userId,
      });
      await runContentChecks(database, userId, revision.id, { persist: true });
      await database.insert(generatedVariants).values({
        parentQuestionId: questionId,
        questionId: made!.id,
        params: next.instance.params,
        paramsKey: key,
      });
      // The variant tests the same topics as its parent.
      const accepted = links.filter((l) => l.approved);
      if (accepted.length) {
        await database.insert(questionConcepts).values(
          accepted.map((l) => ({
            questionId: made!.id,
            conceptId: l.conceptId,
            role: l.role,
            origin: l.origin,
            approved: true,
          })),
        );
      }
    }
    return { created, withheld };
  });
}
