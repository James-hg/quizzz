import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { suggestedConceptsSchema } from "@/lib/schemas";
import { DATA_NOT_INSTRUCTIONS, delimitData, truncate } from "@/server/ai/prompt";
import { AiConsentRequired, AiInvalidOutput, AiUnavailable } from "@/server/ai/errors";
import { requireAiForUser, withAiOperation } from "@/server/ai/guard";
import { normalizeText } from "@/server/content-checks/checks";
import type { Database } from "@/server/db";
import {
  conceptContrasts,
  concepts,
  courses,
  questionConcepts,
  questionRevisions,
  questions,
  questionSets,
} from "@/server/db/schema";
import { conflict } from "@/server/http/errors";
import {
  createJob,
  PermanentJobError,
  type JobHandler,
  type StepOutcome,
} from "@/server/jobs/runner";
import { assertOwnsCourse } from "@/server/auth/ownership";
import { MAX_CONCEPTS_PER_COURSE, questionsForTagging } from "./service";

/**
 * Suggests topics, method tags, contrasts and question tags for one course, as a content job with
 * one model call. The model only proposes: everything is saved unapproved and counts for nothing
 * until the owner accepts it, and the owner can edit it first.
 */

/** Questions sent to the model, and the characters of each prompt it sees. */
export const SUGGEST_MAX_QUESTIONS = 40;
const PROMPT_CHARS = 240;
export const MIN_QUESTIONS = 3;

export const NOT_ENOUGH_QUESTIONS =
  "Add at least three questions to this course before asking for topic suggestions.";

type Input = { courseId: string; questionIds: string[] };

export async function startSuggestions(db: Database, userId: string, courseId: string) {
  await assertOwnsCourse(db, userId, courseId);
  const all = await questionsForTagging(db, userId, courseId);
  if (all.length < MIN_QUESTIONS) throw conflict(NOT_ENOUGH_QUESTIONS, "not_enough_questions");
  return createJob(db, {
    ownerId: userId,
    type: "suggest_concepts",
    input: {
      courseId,
      questionIds: all.slice(0, SUGGEST_MAX_QUESTIONS).map((q) => q.id),
    } satisfies Input,
  });
}

function systemPrompt(course: { title: string; subject: string; language: string | null }) {
  return (
    "You help organise practice questions for a first-year computer science course into topics. " +
    `Course: ${course.title} (${course.subject}${course.language ? `, language: ${course.language}` : ""}). ` +
    "Propose a short list of topics (at most 12), each with a one-sentence description, a few method " +
    "tags (for example 'recursion', 'indexing'), and the labels (Q1, Q2, ...) of the questions that test it. " +
    "Only use labels you were given. Also propose contrasts: pairs of topics students commonly confuse " +
    "(for example a list and a set, '==' and 'is'), each with a short clue that tells them apart. " +
    "Refer to topics in contrasts by the exact names you gave them. Do not write exercises or solutions. " +
    DATA_NOT_INSTRUCTIONS
  );
}

async function run(ctx: Parameters<JobHandler["step"]>[0]): Promise<StepOutcome> {
  const { db, job } = ctx;
  const input = job.input as Input;
  const [course] = await db
    .select()
    .from(courses)
    .where(and(eq(courses.id, input.courseId), eq(courses.ownerId, job.ownerId)));
  if (!course) throw new PermanentJobError("The course for this job no longer exists.");

  const rows = await db
    .select({ id: questions.id, prompt: questionRevisions.prompt })
    .from(questions)
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(
      and(
        inArray(questions.id, input.questionIds),
        eq(questionSets.courseId, course.id),
        eq(questionSets.ownerId, job.ownerId),
      ),
    );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const labelled = input.questionIds
    .filter((id) => byId.has(id))
    .map((id, i) => ({ label: `Q${i + 1}`, id, prompt: byId.get(id)!.prompt }));
  if (labelled.length < MIN_QUESTIONS) throw new PermanentJobError(NOT_ENOUGH_QUESTIONS);

  const existing = await db.select().from(concepts).where(eq(concepts.courseId, course.id));

  let provider;
  try {
    provider = await requireAiForUser(db, job.ownerId);
  } catch (error) {
    if (error instanceof AiUnavailable || error instanceof AiConsentRequired) {
      throw new PermanentJobError(error.message);
    }
    throw error;
  }
  let suggested;
  try {
    suggested = await withAiOperation(
      db,
      { userId: job.ownerId, route: "suggest_concepts" },
      provider,
      (metered) =>
        metered.generateStructured(
          [
            "Group these questions into topics.",
            delimitData(
              "questions",
              labelled.map((q) => `[${q.label}] ${truncate(q.prompt, PROMPT_CHARS)}`).join("\n"),
              12_000,
            ),
            existing.length
              ? `Topics that already exist (reuse these names where they fit):\n${delimitData(
                  "existing topics",
                  existing.map((c) => c.name).join("\n"),
                  2_000,
                )}`
              : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
          suggestedConceptsSchema,
          { system: systemPrompt(course), maxOutputTokens: 3000, temperature: 0.3 },
        ),
    );
  } catch (error) {
    if (error instanceof AiInvalidOutput) {
      throw new PermanentJobError("The assistant's reply could not be read. Try again later.");
    }
    throw error;
  }

  const result = await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await ctx.lockLease(database);
    const byName = new Map<string, string>();
    const current = await database.select().from(concepts).where(eq(concepts.courseId, course.id));
    for (const c of current) byName.set(normalizeText(c.name), c.id);
    let room = MAX_CONCEPTS_PER_COURSE - current.length;
    let newConcepts = 0;
    let links = 0;

    for (const s of suggested.concepts) {
      let id = byName.get(normalizeText(s.name));
      if (!id) {
        if (room <= 0) continue;
        const [row] = await database
          .insert(concepts)
          .values({
            courseId: course.id,
            ownerId: job.ownerId,
            name: s.name,
            description: s.description,
            methodTags: [...new Set(s.methodTags)],
            origin: "ai_proposed",
            approved: false,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) continue;
        id = row.id;
        byName.set(normalizeText(s.name), id);
        room--;
        newConcepts++;
      }
      for (const label of new Set(s.questions)) {
        const q = labelled.find((l) => l.label === label);
        if (!q) continue;
        const [link] = await database
          .insert(questionConcepts)
          .values({ questionId: q.id, conceptId: id, origin: "ai_proposed", approved: false })
          .onConflictDoNothing()
          .returning();
        if (link) links++;
      }
    }

    let contrasts = 0;
    for (const c of suggested.contrasts) {
      const a = byName.get(normalizeText(c.a));
      const b = byName.get(normalizeText(c.b));
      if (!a || !b || a === b) continue;
      const [x, y] = a < b ? [a, b] : [b, a];
      const [row] = await database
        .insert(conceptContrasts)
        .values({
          courseId: course.id,
          conceptAId: x,
          conceptBId: y,
          distinguishingClue: c.clue,
          origin: "ai_proposed",
          approved: false,
        })
        .onConflictDoNothing()
        .returning();
      if (row) contrasts++;
    }
    return { newConcepts, links, contrasts };
  });

  if (result.newConcepts + result.links + result.contrasts === 0) {
    throw new PermanentJobError("The assistant had no new topics to suggest for these questions.");
  }
  return {
    cursor: null,
    progress: 100,
    label: `Done: ${result.newConcepts} topic${result.newConcepts === 1 ? "" : "s"}, ${result.links} question tag${result.links === 1 ? "" : "s"} and ${result.contrasts} contrast${result.contrasts === 1 ? "" : "s"} to review`,
    done: true,
  };
}

export const suggestConceptsHandler: JobHandler = { step: run };
