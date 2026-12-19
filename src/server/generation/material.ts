import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  contentToRevision,
  generatedFromMaterialSchema,
  type QuestionContent,
} from "@/lib/schemas";
import { assertOwnsCourse } from "@/server/auth/ownership";
import { DATA_NOT_INSTRUCTIONS, delimitData } from "@/server/ai/prompt";
import { AiInvalidOutput, AiConsentRequired, AiUnavailable } from "@/server/ai/errors";
import { requireAiForUser, withAiOperation } from "@/server/ai/guard";
import { evaluateCandidate, runContentChecks } from "@/server/content-checks/service";
import { failedRequired, normalizeText } from "@/server/content-checks/checks";
import type { Database } from "@/server/db";
import { addRevision } from "@/server/db/repositories/questions";
import {
  courses,
  questionRevisions,
  questionSets,
  questions,
  sourceDocuments,
  sourceSegments,
} from "@/server/db/schema";
import { conflict, notFound } from "@/server/http/errors";
import {
  createJob,
  PermanentJobError,
  type ContentJob,
  type JobHandler,
  type StepOutcome,
} from "@/server/jobs/runner";
import { locationOf } from "@/server/retrieval/segments";
import type { Anchor } from "@/lib/schemas";

/**
 * Practice questions drafted from a student's own material, as a content job: one bounded group of
 * passages per step, one model call per step. The model only proposes. Each question must cite
 * passages it was given and quote words from them; anything that fails the required content checks
 * is discarded, never saved. What is saved is excluded, `ai_proposed` and unreviewed, so it cannot
 * reach scored practice until the owner approves it in the review queue.
 */

/** Passages in one group sent to the model, and the characters they may add up to. */
export const GROUP_MAX_SEGMENTS = 12;
export const GROUP_MAX_CHARS = 3_500;
/** A job reads at most this many groups, so its cost has a ceiling. */
export const MAX_GROUPS = 12;
const MIN_PASSAGE_CHARS = 40;
const PER_GROUP_MAX = 3;

export const NOT_ENOUGH_MATERIAL =
  "There is not enough material here to write reliable questions from. Add more notes or slides, or write the questions yourself.";

type Input = {
  sourceDocumentId: string;
  questionSetId: string;
  count: number;
  /** Passage ids in reading order, grouped; fixed when the job is created. */
  groups: string[][];
};
type Cursor = { next: number; produced: number; discarded: number; groupsFailed: number };

/** Splits a document's usable passages into groups, in reading order. */
export function groupPassages(passages: { id: string; text: string }[]): string[][] {
  const groups: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const p of passages) {
    if (p.text.length > GROUP_MAX_CHARS) continue; // never cut a passage: a citation must match it exactly
    if (
      current.length > 0 &&
      (current.length >= GROUP_MAX_SEGMENTS || chars + p.text.length > GROUP_MAX_CHARS)
    ) {
      groups.push(current);
      current = [];
      chars = 0;
    }
    current.push(p.id);
    chars += p.text.length;
  }
  if (current.length > 0) groups.push(current);
  // A group too short to hold a question is not worth a model call.
  return groups.filter((g) => g.length > 0).slice(0, MAX_GROUPS);
}

/**
 * Starts generating from one of the owner's imported documents. Creates the (empty) question set
 * the proposals will be saved into, and the job. 409 when the document has too little to use.
 */
export async function startGeneration(
  db: Database,
  userId: string,
  input: { sourceDocumentId: string; count: number },
) {
  const [document] = await db
    .select()
    .from(sourceDocuments)
    .where(
      and(eq(sourceDocuments.id, input.sourceDocumentId), eq(sourceDocuments.ownerId, userId)),
    );
  if (!document) throw notFound("Document not found");
  await assertOwnsCourse(db, userId, document.courseId);

  const passages = await db
    .select({ id: sourceSegments.id, text: sourceSegments.text })
    .from(sourceSegments)
    .where(
      and(
        eq(sourceSegments.sourceDocumentId, document.id),
        sql`length(${sourceSegments.text}) >= ${MIN_PASSAGE_CHARS}`,
        sql`${sourceSegments.kind} <> 'table'`,
      ),
    )
    .orderBy(asc(sourceSegments.ordinal));
  const groups = groupPassages(passages);
  if (groups.length === 0) throw conflict(NOT_ENOUGH_MATERIAL, "not_enough_material");

  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const [set] = await database
      .insert(questionSets)
      .values({
        courseId: document.courseId,
        ownerId: userId,
        title: `Practice from ${document.filename}`.slice(0, 120),
        origin: "manual",
      })
      .returning();
    const job = await createJob(database, {
      ownerId: userId,
      type: "generate_questions",
      input: {
        sourceDocumentId: document.id,
        questionSetId: set!.id,
        count: input.count,
        groups,
      } satisfies Input,
    });
    return { job, questionSetId: set!.id };
  });
}

const OPTION_IDS = ["a", "b", "c", "d"] as const;

type Labelled = { label: string; id: string; text: string; location: string };

function buildPrompt(count: number, passages: Labelled[], existing: string[]) {
  const material = passages
    .map((p) => `[${p.label}] (${p.location || "passage"})\n${p.text}`)
    .join("\n\n");
  return [
    `Write up to ${count} multiple-choice practice questions that the passages below answer.`,
    delimitData("passages", material, GROUP_MAX_CHARS + 2_000),
    existing.length
      ? `Do not repeat these questions:\n${delimitData("existing questions", existing.join("\n"), 2_000)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function systemPrompt(course: { title: string; subject: string; language: string | null }) {
  return (
    `You write practice questions for a first-year computer science student from their own notes. ` +
    `Course: ${course.title} (${course.subject}${course.language ? `, language: ${course.language}` : ""}). ` +
    "Use only what the passages say. If they do not contain enough to write a reliable question, return " +
    '"notEnoughMaterial": true and no questions. Never invent facts that are not in the passages. ' +
    "Each question has exactly 4 options and exactly one correct option, with plausible wrong options, " +
    "and never 'all of the above'. Put any code inside the question text, in the course's language. " +
    "Cite the passages it rests on by label (S1, S2, ...) in `sources`, and copy a short stretch of words " +
    "(under 300 characters) from a cited passage into `excerpt`, exactly as written. " +
    "If anything about a question is unclear or doubtful, set `issue` to say what. " +
    "Do not write exercises whose answer is a full program. " +
    DATA_NOT_INSTRUCTIONS
  );
}

/** One group: ask the model, check what comes back, save what passes. Returns counts. */
async function runGroup(
  ctx: { db: Database; job: ContentJob; lockLease(tx: Database): Promise<void> },
  input: Input,
  groupIndex: number,
  wanted: number,
): Promise<{ saved: number; discarded: number; invalid: boolean }> {
  const { db, job } = ctx;
  const ids = input.groups[groupIndex]!;
  const rows = await db
    .select({
      id: sourceSegments.id,
      text: sourceSegments.text,
      anchor: sourceSegments.anchor,
      ordinal: sourceSegments.ordinal,
    })
    .from(sourceSegments)
    .innerJoin(sourceDocuments, eq(sourceSegments.sourceDocumentId, sourceDocuments.id))
    .where(
      and(
        inArray(sourceSegments.id, ids),
        eq(sourceDocuments.ownerId, job.ownerId),
        eq(sourceDocuments.id, input.sourceDocumentId),
      ),
    )
    .orderBy(asc(sourceSegments.ordinal));
  const passages: Labelled[] = rows.map((r, i) => ({
    label: `S${i + 1}`,
    id: r.id,
    text: r.text,
    location: locationOf(r.anchor as Anchor),
  }));
  if (passages.length === 0) return { saved: 0, discarded: 0, invalid: false };

  const [setRow] = await db
    .select({ set: questionSets, course: courses })
    .from(questionSets)
    .innerJoin(courses, eq(questionSets.courseId, courses.id))
    .where(and(eq(questionSets.id, input.questionSetId), eq(questionSets.ownerId, job.ownerId)));
  if (!setRow) throw new PermanentJobError("The question set for this job no longer exists.");
  const existing = (
    await db
      .select({ prompt: questionRevisions.prompt })
      .from(questions)
      .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
      .where(eq(questions.questionSetId, setRow.set.id))
  ).map((r) => r.prompt);

  let provider;
  try {
    provider = await requireAiForUser(db, job.ownerId);
  } catch (error) {
    if (error instanceof AiUnavailable || error instanceof AiConsentRequired) {
      throw new PermanentJobError(error.message);
    }
    throw error;
  }

  let generated;
  try {
    generated = await withAiOperation(
      db,
      { userId: job.ownerId, route: "generate_from_material" },
      provider,
      (metered) =>
        metered.generateStructured(
          buildPrompt(Math.min(wanted, PER_GROUP_MAX), passages, existing.slice(-20)),
          generatedFromMaterialSchema,
          {
            system: systemPrompt({
              title: setRow.course.title,
              subject: setRow.course.subject,
              language: setRow.course.language,
            }),
            maxOutputTokens: 3000,
            temperature: 0.4,
          },
        ),
    );
  } catch (error) {
    // A reply that cannot be read costs this group only; other errors (quota) retry the step.
    if (error instanceof AiInvalidOutput) return { saved: 0, discarded: 0, invalid: true };
    throw error;
  }
  if (generated.notEnoughMaterial) return { saved: 0, discarded: 0, invalid: false };

  const seen = new Set(existing.map(normalizeText));
  type Ready = {
    content: QuestionContent;
    citations: { segmentId: string; excerpt: string }[];
  };
  const ready: Ready[] = [];
  let discarded = 0;
  for (const q of generated.questions.slice(0, wanted)) {
    const cited = [...new Set(q.sources)].map((label) => passages.find((p) => p.label === label));
    // A label that was never given, a flagged doubt, or a repeat: not saved.
    if (q.issue || cited.some((c) => !c) || seen.has(normalizeText(q.prompt))) {
      discarded++;
      continue;
    }
    const content: QuestionContent = {
      type: "mcq_single",
      prompt: q.prompt,
      options: q.options.map((text, i) => ({ id: OPTION_IDS[i]!, text })),
      correctOptionIds: [OPTION_IDS[q.correctIndex]!],
      ...(q.explanation ? { explanation: q.explanation } : {}),
    } as QuestionContent;
    // Cite only the passages that really contain the quoted words. None at all: not saved.
    const citations = cited
      .filter((c) => normalizeText(c!.text).includes(normalizeText(q.excerpt)))
      .map((c) => ({ segmentId: c!.id, excerpt: q.excerpt }));
    if (citations.length === 0) {
      discarded++;
      continue;
    }
    const { results } = await evaluateCandidate(
      db,
      { userId: job.ownerId, courseId: setRow.set.courseId, baseline: null },
      content as unknown as Record<string, unknown>,
      citations,
    );
    if (failedRequired(results).length > 0) {
      discarded++;
      continue;
    }
    seen.add(normalizeText(q.prompt));
    ready.push({ content, citations });
  }

  if (ready.length === 0) return { saved: 0, discarded, invalid: false };

  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await ctx.lockLease(database);
    const [last] = await database
      .select({ n: sql<number>`coalesce(max(${questions.position}), -1)` })
      .from(questions)
      .where(eq(questions.questionSetId, setRow.set.id));
    let position = (last?.n ?? -1) + 1;
    for (const item of ready) {
      const [question] = await database
        .insert(questions)
        .values({ questionSetId: setRow.set.id, position: position++, status: "excluded" })
        .returning();
      const revision = await addRevision(
        database,
        question!.id,
        {
          ...contentToRevision(item.content),
          origin: "ai_proposed",
          evidenceStatus: "generated_unreviewed",
          createdBy: job.ownerId,
        },
        {
          sourceLinks: item.citations.map((c) => ({ ...c, relationship: "evidence" as const })),
        },
      );
      await runContentChecks(database, job.ownerId, revision.id, { persist: true });
    }
  });
  return { saved: ready.length, discarded, invalid: false };
}

/** Removes the set a stopped job created if nothing was saved into it. */
async function dropEmptySet(tx: Database, job: ContentJob) {
  const input = job.input as Input;
  await tx
    .delete(questionSets)
    .where(
      and(
        eq(questionSets.id, input.questionSetId),
        eq(questionSets.ownerId, job.ownerId),
        sql`not exists (select 1 from ${questions} where ${questions.questionSetId} = ${questionSets.id})`,
      ),
    );
}

export const generateQuestionsHandler: JobHandler = {
  async step(ctx) {
    const input = ctx.job.input as Input;
    const cursor = (ctx.job.cursor as Cursor | null) ?? {
      next: 0,
      produced: 0,
      discarded: 0,
      groupsFailed: 0,
    };
    const total = input.groups.length;

    if (cursor.next < total && cursor.produced < input.count) {
      const result = await runGroup(ctx, input, cursor.next, input.count - cursor.produced);
      const next: Cursor = {
        next: cursor.next + 1,
        produced: cursor.produced + result.saved,
        discarded: cursor.discarded + result.discarded,
        groupsFailed: cursor.groupsFailed + (result.invalid ? 1 : 0),
      };
      const more = next.next < total && next.produced < input.count;
      if (more) {
        return {
          cursor: next,
          progress: Math.round((100 * next.next) / total),
          label: `Writing questions (${next.produced} so far)`,
          done: false,
        } satisfies StepOutcome;
      }
      return finish(next);
    }
    return finish(cursor);
  },
  onFailed: (tx, job) => dropEmptySet(tx, job),
  onCancelled: (tx, job) => dropEmptySet(tx, job),
};

function finish(c: Cursor): StepOutcome {
  if (c.produced === 0) throw new PermanentJobError(NOT_ENOUGH_MATERIAL);
  const discarded =
    c.discarded > 0 ? `, ${c.discarded} discarded because they failed the checks` : "";
  return {
    cursor: null,
    progress: 100,
    label: `Done: ${c.produced} ${c.produced === 1 ? "question" : "questions"} ready to review${discarded}`,
    done: true,
  };
}
