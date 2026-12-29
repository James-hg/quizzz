import "server-only";
import { and, asc, count, eq, inArray, or, sql, isNull } from "drizzle-orm";
import type { CreateConceptInput, CreateContrastInput, UpdateConceptInput } from "@/lib/schemas";
import { assertOwnsCourse, assertOwnsQuestion } from "@/server/auth/ownership";
import type { Database } from "@/server/db";
import {
  conceptContrasts,
  conceptEvidence,
  concepts,
  questionConcepts,
  questionRevisions,
  questionSets,
  topicLessons,
  questions,
} from "@/server/db/schema";
import { badRequest, conflict, notFound } from "@/server/http/errors";
import { normalizeText } from "@/server/content-checks/checks";

/** A course has at most this many topics, so lists and suggestions stay readable. */
export const MAX_CONCEPTS_PER_COURSE = 60;

const isUnique = (error: unknown) =>
  (error as { cause?: { code?: string } }).cause?.code === "23505";

/** Two names with the same key are the same topic: capitals and spacing do not count. */
export const topicKey = (name: string) => normalizeText(name);

/**
 * The course's topics, holding their names until the transaction ends, so two requests cannot both
 * find a name free. There is no database constraint for this: older courses may already have names
 * that differ only in capitals, and those are left as they are.
 */
export async function lockTopics(tx: Database, courseId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`topics:${courseId}`}, 0))`);
  return tx
    .select({ id: concepts.id, name: concepts.name })
    .from(concepts)
    .where(eq(concepts.courseId, courseId));
}

const duplicateTopic = () =>
  conflict("This course already has a topic with that name.", "duplicate_topic");

async function ownedConcept(db: Database, userId: string, courseId: string, conceptId: string) {
  const [row] = await db
    .select()
    .from(concepts)
    .where(
      and(
        eq(concepts.id, conceptId),
        eq(concepts.courseId, courseId),
        eq(concepts.ownerId, userId),
      ),
    );
  if (!row) throw notFound("Topic not found");
  return row;
}

/** An accepted topic of the user's course, or 404. */
export async function assertOwnsTopic(
  db: Database,
  userId: string,
  courseId: string,
  conceptId: string,
) {
  const row = await ownedConcept(db, userId, courseId, conceptId);
  if (!row.approved) throw notFound("Topic not found");
  return row;
}

/** Topics, contrasts and how many questions each topic has, for one course. */
export async function listConcepts(db: Database, userId: string, courseId: string) {
  await assertOwnsCourse(db, userId, courseId);
  const rows = await db
    .select()
    .from(concepts)
    .where(and(eq(concepts.courseId, courseId), eq(concepts.ownerId, userId)))
    .orderBy(asc(concepts.name));
  const links = await db
    .select({
      conceptId: questionConcepts.conceptId,
      approved: questionConcepts.approved,
      n: count(),
    })
    .from(questionConcepts)
    .innerJoin(concepts, eq(questionConcepts.conceptId, concepts.id))
    .where(eq(concepts.courseId, courseId))
    .groupBy(questionConcepts.conceptId, questionConcepts.approved);
  const contrasts = await db
    .select()
    .from(conceptContrasts)
    .where(eq(conceptContrasts.courseId, courseId))
    .orderBy(asc(conceptContrasts.createdAt));
  const counts = (id: string, approved: boolean) =>
    links.find((l) => l.conceptId === id && l.approved === approved)?.n ?? 0;
  return {
    concepts: rows.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      methodTags: c.methodTags,
      origin: c.origin,
      approved: c.approved,
      questionCount: counts(c.id, true),
      suggestedQuestionCount: counts(c.id, false),
    })),
    contrasts: contrasts.map((c) => ({
      id: c.id,
      conceptAId: c.conceptAId,
      conceptBId: c.conceptBId,
      distinguishingClue: c.distinguishingClue,
      origin: c.origin,
      approved: c.approved,
    })),
  };
}

export async function createConcept(
  db: Database,
  userId: string,
  courseId: string,
  input: CreateConceptInput,
) {
  await assertOwnsCourse(db, userId, courseId);
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const existing = await lockTopics(database, courseId);
    if (existing.length >= MAX_CONCEPTS_PER_COURSE) {
      throw conflict(
        `A course can have at most ${MAX_CONCEPTS_PER_COURSE} topics.`,
        "too_many_topics",
      );
    }
    if (existing.some((c) => topicKey(c.name) === topicKey(input.name))) throw duplicateTopic();
    const [row] = await database
      .insert(concepts)
      .values({
        courseId,
        ownerId: userId,
        name: input.name,
        description: input.description,
        methodTags: dedupe(input.methodTags),
      })
      .returning();
    return row!;
  });
}

const dedupe = (tags: string[]) => [...new Set(tags.map((t) => t.trim()))].filter(Boolean);

/** Accepting a suggestion also accepts the question links the model proposed for that topic. */
export async function updateConcept(
  db: Database,
  userId: string,
  courseId: string,
  conceptId: string,
  input: UpdateConceptInput,
) {
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await ownedConcept(database, userId, courseId, conceptId);
    const { approve, methodTags, ...rest } = input;
    if (rest.name !== undefined) {
      const topics = await lockTopics(database, courseId);
      const key = topicKey(rest.name);
      // A name that changes only in capitals is always allowed, also in a course that already
      // has two such topics.
      const renamed = topicKey(topics.find((c) => c.id === conceptId)!.name) !== key;
      if (renamed && topics.some((c) => c.id !== conceptId && topicKey(c.name) === key)) {
        throw duplicateTopic();
      }
    }
    try {
      const [row] = await database
        .update(concepts)
        .set({
          ...rest,
          ...(methodTags ? { methodTags: dedupe(methodTags) } : {}),
          ...(approve ? { approved: true } : {}),
          updatedAt: new Date(),
        })
        .where(eq(concepts.id, conceptId))
        .returning();
      if (approve) {
        await database
          .update(questionConcepts)
          .set({ approved: true })
          .where(eq(questionConcepts.conceptId, conceptId));
      }
      return row!;
    } catch (error) {
      // The database still refuses an exact repeat.
      if (isUnique(error)) throw duplicateTopic();
      throw error;
    }
  });
}

/**
 * Deletes a topic with its question links and contrasts. Its evidence counters go too: they are a
 * summary derived from attempts, and the attempts themselves are never touched.
 */
export async function deleteConcept(
  db: Database,
  userId: string,
  courseId: string,
  conceptId: string,
) {
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await ownedConcept(database, userId, courseId, conceptId);
    await database.delete(conceptEvidence).where(eq(conceptEvidence.conceptId, conceptId));
    await database.delete(concepts).where(eq(concepts.id, conceptId));
  });
}

/** Moves everything from one topic into another, then removes the first. */
export async function mergeConcept(
  db: Database,
  userId: string,
  courseId: string,
  fromId: string,
  intoId: string,
) {
  if (fromId === intoId) throw badRequest("Pick a different topic to merge into.", "invalid_merge");
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await ownedConcept(database, userId, courseId, fromId);
    const into = await ownedConcept(database, userId, courseId, intoId);

    // Question links: keep the strongest existing link when a question has both topics.
    const mine = await database
      .select()
      .from(questionConcepts)
      .where(eq(questionConcepts.conceptId, fromId));
    for (const link of mine) {
      await database
        .insert(questionConcepts)
        .values({
          questionId: link.questionId,
          conceptId: intoId,
          role: link.role,
          origin: link.origin,
          approved: link.approved,
        })
        .onConflictDoUpdate({
          target: [questionConcepts.questionId, questionConcepts.conceptId],
          set: {
            approved: sql`${questionConcepts.approved} or excluded.approved`,
            role: sql`case when ${questionConcepts.role} = 'primary' or excluded.role = 'primary' then 'primary' else 'secondary' end`,
          },
        });
    }

    // Evidence adds up per student.
    const evidence = await database
      .select()
      .from(conceptEvidence)
      .where(eq(conceptEvidence.conceptId, fromId));
    for (const e of evidence) {
      await database
        .insert(conceptEvidence)
        .values({ ...e, conceptId: intoId })
        .onConflictDoUpdate({
          target: [conceptEvidence.userId, conceptEvidence.conceptId],
          set: {
            independentCorrect: sql`${conceptEvidence.independentCorrect} + ${e.independentCorrect}`,
            assistedCorrect: sql`${conceptEvidence.assistedCorrect} + ${e.assistedCorrect}`,
            newProblemChecks: sql`${conceptEvidence.newProblemChecks} + ${e.newProblemChecks}`,
            lastAt: sql`greatest(${conceptEvidence.lastAt}, excluded.last_at)`,
          },
        });
    }
    await database.delete(conceptEvidence).where(eq(conceptEvidence.conceptId, fromId));

    // Contrasts that involved the topic move over, unless that would pair it with itself or
    // repeat a pair that already exists.
    const contrasts = await database
      .select()
      .from(conceptContrasts)
      .where(or(eq(conceptContrasts.conceptAId, fromId), eq(conceptContrasts.conceptBId, fromId)));
    for (const c of contrasts) {
      const other = c.conceptAId === fromId ? c.conceptBId : c.conceptAId;
      if (other === intoId) continue;
      const [a, b] = ordered(intoId, other);
      await database
        .insert(conceptContrasts)
        .values({
          courseId,
          conceptAId: a,
          conceptBId: b,
          distinguishingClue: c.distinguishingClue,
          origin: c.origin,
          approved: c.approved,
        })
        .onConflictDoNothing();
    }

    await database
      .update(topicLessons)
      .set({ conceptId: intoId })
      .where(eq(topicLessons.conceptId, fromId));

    await database.delete(concepts).where(eq(concepts.id, fromId));
    return into;
  });
}

const ordered = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);

export async function createContrast(
  db: Database,
  userId: string,
  courseId: string,
  input: CreateContrastInput,
) {
  if (input.conceptAId === input.conceptBId) {
    throw badRequest("A contrast needs two different topics.", "invalid_contrast");
  }
  await assertOwnsCourse(db, userId, courseId);
  const found = await db
    .select({ id: concepts.id })
    .from(concepts)
    .where(
      and(
        inArray(concepts.id, [input.conceptAId, input.conceptBId]),
        eq(concepts.courseId, courseId),
        eq(concepts.ownerId, userId),
      ),
    );
  if (found.length !== 2) throw notFound("Topic not found");
  const [a, b] = ordered(input.conceptAId, input.conceptBId);
  try {
    const [row] = await db
      .insert(conceptContrasts)
      .values({
        courseId,
        conceptAId: a,
        conceptBId: b,
        distinguishingClue: input.distinguishingClue,
      })
      .returning();
    return row!;
  } catch (error) {
    if (isUnique(error))
      throw conflict("These two topics already have a contrast.", "duplicate_contrast");
    throw error;
  }
}

async function ownedContrast(db: Database, userId: string, courseId: string, id: string) {
  await assertOwnsCourse(db, userId, courseId);
  const [row] = await db
    .select()
    .from(conceptContrasts)
    .where(and(eq(conceptContrasts.id, id), eq(conceptContrasts.courseId, courseId)));
  if (!row) throw notFound("Contrast not found");
  return row;
}

export async function updateContrast(
  db: Database,
  userId: string,
  courseId: string,
  id: string,
  input: { distinguishingClue?: string; approve?: true },
) {
  await ownedContrast(db, userId, courseId, id);
  const [row] = await db
    .update(conceptContrasts)
    .set({
      ...(input.distinguishingClue ? { distinguishingClue: input.distinguishingClue } : {}),
      ...(input.approve ? { approved: true } : {}),
    })
    .where(eq(conceptContrasts.id, id))
    .returning();
  return row!;
}

export async function deleteContrast(db: Database, userId: string, courseId: string, id: string) {
  await ownedContrast(db, userId, courseId, id);
  await db.delete(conceptContrasts).where(eq(conceptContrasts.id, id));
}

/** The topics tagged on a question, including suggestions that are waiting for approval. */
export async function questionConceptsOf(db: Database, userId: string, questionId: string) {
  await assertOwnsQuestion(db, userId, questionId);
  return db
    .select({
      conceptId: questionConcepts.conceptId,
      name: concepts.name,
      role: questionConcepts.role,
      origin: questionConcepts.origin,
      approved: questionConcepts.approved,
    })
    .from(questionConcepts)
    .innerJoin(concepts, eq(questionConcepts.conceptId, concepts.id))
    .where(eq(questionConcepts.questionId, questionId))
    .orderBy(asc(concepts.name));
}

/**
 * Replaces a question's topics with the owner's choice. Every link saved here is approved. A link
 * that was an AI suggestion keeps its origin so it stays visible as one.
 */
export async function setQuestionConcepts(
  db: Database,
  userId: string,
  questionId: string,
  input: { conceptId: string; role: "primary" | "secondary" }[],
) {
  const question = await assertOwnsQuestion(db, userId, questionId);
  const [set] = await db
    .select({ courseId: questionSets.courseId })
    .from(questionSets)
    .where(eq(questionSets.id, question.questionSetId));
  const ids = [...new Set(input.map((i) => i.conceptId))];
  if (ids.length) {
    const found = await db
      .select({ id: concepts.id })
      .from(concepts)
      .where(
        and(
          inArray(concepts.id, ids),
          eq(concepts.courseId, set!.courseId),
          eq(concepts.ownerId, userId),
        ),
      );
    if (found.length !== ids.length) throw notFound("Topic not found");
  }
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const before = await database
      .select()
      .from(questionConcepts)
      .where(eq(questionConcepts.questionId, questionId));
    await database.delete(questionConcepts).where(eq(questionConcepts.questionId, questionId));
    const seen = new Set<string>();
    for (const item of input) {
      if (seen.has(item.conceptId)) continue;
      seen.add(item.conceptId);
      await database.insert(questionConcepts).values({
        questionId,
        conceptId: item.conceptId,
        role: item.role,
        origin: before.find((b) => b.conceptId === item.conceptId)?.origin ?? "manual",
        approved: true,
      });
    }
  });
  return questionConceptsOf(db, userId, questionId);
}

/** The course's questions, as short prompts, for tagging screens and for suggestions. */
export async function questionsForTagging(db: Database, userId: string, courseId: string) {
  await assertOwnsCourse(db, userId, courseId);
  return db
    .select({ id: questions.id, prompt: questionRevisions.prompt })
    .from(questions)
    .innerJoin(questionSets, eq(questions.questionSetId, questionSets.id))
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(
      and(
        eq(questionSets.courseId, courseId),
        eq(questionSets.ownerId, userId),
        isNull(questionSets.archivedAt),
        eq(questions.status, "active"),
      ),
    )
    .orderBy(asc(questions.createdAt));
}

/** Active questions of a course with the topic ids tagged on each (suggested ones marked). */
export async function listTagging(db: Database, userId: string, courseId: string) {
  const qs = await questionsForTagging(db, userId, courseId);
  if (qs.length === 0) return [];
  const links = await db
    .select({
      questionId: questionConcepts.questionId,
      conceptId: questionConcepts.conceptId,
      approved: questionConcepts.approved,
    })
    .from(questionConcepts)
    .where(
      inArray(
        questionConcepts.questionId,
        qs.map((q) => q.id),
      ),
    );
  return qs.map((q) => ({
    id: q.id,
    prompt: q.prompt,
    tags: links
      .filter((l) => l.questionId === q.id)
      .map((l) => ({ conceptId: l.conceptId, approved: l.approved })),
  }));
}
