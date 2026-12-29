import "server-only";
import { randomInt } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { classifyQuestion } from "@/lib/playability";
import { assertOwnsCourse, assertOwnsQuestionSet } from "@/server/auth/ownership";
import type { Database } from "@/server/db";
import { addRevision } from "@/server/db/repositories/questions";
import { archivedError, isSetArchived } from "@/server/content/archive";
import {
  approvedHints,
  courses,
  questionImages,
  questionRevisionImages,
  questionRevisions,
  questionSets,
  questions,
  sharedSets,
} from "@/server/db/schema";
import { conflict, notFound } from "@/server/http/errors";
import type { StorageAdapter } from "@/server/storage/types";
import { questionOrder } from "@/server/content/positions";
import { cleanText } from "@/server/text";

/**
 * Sharing a question set, tutor to students. The owner publishes a set and gets a join code;
 * a signed-in student who has the code adds their own copy of the set's playable questions.
 *
 * Sharing only distributes. Nothing flows back: the owner can never see who joined, how many
 * did, or anything they did with their copy. A copy is the student's own, fully independent
 * set (later edits to the original never reach it), and revoking a code only stops new copies.
 */

/** Lowercase letters and digits that cannot be misread for each other (no 0/o, 1/l/i). */
const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
/** 12 characters of 31: about 59 bits, far beyond guessing. */
export const CODE_LENGTH = 12;

export function newJoinCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/** Codes are typed by people: case and stray spaces or dashes do not matter. */
export const normalizeCode = (code: string) =>
  cleanText(code)
    .toLowerCase()
    .replace(/[\s-]+/g, "");

export type ShareView = {
  code: string;
  path: string;
  title: string;
  createdAt: string;
};

export type ShareStatus = {
  share: ShareView | null;
  /** Questions a copy would get now, and questions left out (not playable). */
  sharedCount: number;
  leftOutCount: number;
};

const viewOf = (row: typeof sharedSets.$inferSelect): ShareView => ({
  code: row.code,
  path: `/join/${row.code}`,
  title: row.title,
  createdAt: row.createdAt.toISOString(),
});

/** The questions of a set, in order, that a copy would get: only playable ones. */
async function playableQuestions(db: Database, setId: string) {
  const rows = await db
    .select({ question: questions, revision: questionRevisions })
    .from(questions)
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(eq(questions.questionSetId, setId))
    .orderBy(...questionOrder);
  const playable = rows.filter(
    (r) =>
      classifyQuestion({
        status: r.question.status,
        evidenceStatus: r.revision.evidenceStatus,
        answerKind: r.revision.answerKey.kind,
      }) === "playable",
  );
  return { playable, total: rows.length };
}

async function liveShareOf(db: Database, setId: string) {
  const [row] = await db
    .select()
    .from(sharedSets)
    .where(and(eq(sharedSets.questionSetId, setId), isNull(sharedSets.revokedAt)));
  return row;
}

export async function getShareStatus(
  db: Database,
  userId: string,
  setId: string,
): Promise<ShareStatus> {
  await assertOwnsQuestionSet(db, userId, setId);
  const { playable, total } = await playableQuestions(db, setId);
  const live = await liveShareOf(db, setId);
  return {
    share: live ? viewOf(live) : null,
    sharedCount: playable.length,
    leftOutCount: total - playable.length,
  };
}

/** Publishes a set, or returns its live share. Copies are made when students join. */
export async function publishSet(
  db: Database,
  userId: string,
  setId: string,
): Promise<ShareStatus> {
  const set = await assertOwnsQuestionSet(db, userId, setId);
  if (set.origin === "shared") {
    throw conflict("A copy of someone else's shared set cannot be shared again.", "shared_copy");
  }
  if (await isSetArchived(db, setId)) throw archivedError("set");
  const { playable } = await playableQuestions(db, setId);
  if (playable.length === 0) {
    throw conflict(
      "This set has no questions that can be practised yet, so there is nothing to share.",
      "nothing_to_share",
    );
  }
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await database.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`share:${setId}`}, 0))`,
    );
    if (await liveShareOf(database, setId)) return;
    await database
      .insert(sharedSets)
      .values({ ownerId: userId, questionSetId: setId, code: newJoinCode(), title: set.title });
  });
  return getShareStatus(db, userId, setId);
}

/** Stops new copies. Copies students already made stay theirs. */
export async function revokeShare(db: Database, userId: string, setId: string): Promise<void> {
  await assertOwnsQuestionSet(db, userId, setId);
  const revoked = await db
    .update(sharedSets)
    .set({ revokedAt: new Date() })
    .where(and(eq(sharedSets.questionSetId, setId), isNull(sharedSets.revokedAt)))
    .returning({ id: sharedSets.id });
  if (revoked.length === 0) throw notFound("This set is not shared");
}

/**
 * A live share by its code. Unknown and revoked codes are the same 404. `away` is true while the
 * set is archived: it takes no new students then, and the same 404 tells them so.
 */
async function liveShareByCode(db: Database, code: string) {
  const normalized = normalizeCode(code);
  if (normalized.length !== CODE_LENGTH) throw notFound("Share code not found");
  const [row] = await db
    .select({ share: sharedSets, set: questionSets, courseArchivedAt: courses.archivedAt })
    .from(sharedSets)
    .innerJoin(questionSets, eq(questionSets.id, sharedSets.questionSetId))
    .innerJoin(courses, eq(courses.id, questionSets.courseId))
    .where(and(eq(sharedSets.code, normalized), isNull(sharedSets.revokedAt)));
  if (!row) throw notFound("Share code not found");
  return {
    share: row.share,
    set: row.set,
    away: Boolean(row.set.archivedAt ?? row.courseArchivedAt),
  };
}

async function existingCopy(db: Database, userId: string, shareId: string) {
  const [row] = await db
    .select({ id: questionSets.id, courseId: questionSets.courseId })
    .from(questionSets)
    .where(and(eq(questionSets.ownerId, userId), eq(questionSets.sharedSetId, shareId)));
  return row;
}

export type SharePreview = {
  title: string;
  questionCount: number;
  /** The student's existing copy, if they already joined. */
  copy: { courseId: string; questionSetId: string } | null;
  /** The share is the caller's own set. */
  own: boolean;
};

/** What a student sees before joining. Says nothing about the owner or other students. */
export async function previewShare(
  db: Database,
  userId: string,
  code: string,
): Promise<SharePreview> {
  const { share, set, away } = await liveShareByCode(db, code);
  const copy = await existingCopy(db, userId, share.id);
  // A student who already joined is still led to their own copy.
  if (away && !copy) throw notFound("Share code not found");
  const { playable } = await playableQuestions(db, set.id);
  return {
    title: share.title,
    questionCount: playable.length,
    copy: copy ? { courseId: copy.courseId, questionSetId: copy.id } : null,
    own: share.ownerId === userId,
  };
}

export type JoinTarget = { courseId: string } | { newCourse: true };
export type JoinResult = {
  courseId: string;
  questionSetId: string;
  questionCount: number;
  alreadyJoined: boolean;
};

/**
 * Adds the caller's own copy of a shared set: its playable questions as they are now, with
 * images (the bytes are copied into the student's storage) and reviewed hints that cite no
 * source. The owner's course material is not shared, so source links are not copied.
 * Idempotent per student and share; a per-student lock makes concurrent joins safe.
 */
export async function joinShare(
  db: Database,
  storage: StorageAdapter,
  userId: string,
  code: string,
  target: JoinTarget,
): Promise<JoinResult> {
  const { share, set, away } = await liveShareByCode(db, code);
  if (share.ownerId === userId) {
    throw conflict("This is your own set; there is nothing to join.", "own_share");
  }
  const found = await existingCopy(db, userId, share.id);
  if (found) return copyResult(db, found, true);
  if (away) throw notFound("Share code not found");
  if ("courseId" in target) {
    const course = await assertOwnsCourse(db, userId, target.courseId);
    if (course.archivedAt) throw archivedError("course");
  }

  const putKeys: string[] = [];
  try {
    return await db.transaction(async (tx) => {
      const database = tx as unknown as Database;
      await database.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`join:${userId}:${share.id}`}, 0))`,
      );
      const raced = await existingCopy(database, userId, share.id);
      if (raced) return copyResult(database, raced, true);

      const { playable } = await playableQuestions(database, set.id);
      if (playable.length === 0) {
        throw conflict("This shared set has nothing to practise right now.", "nothing_to_share");
      }

      let courseId: string;
      if ("courseId" in target) {
        courseId = target.courseId;
      } else {
        const [source] = await database
          .select({ subject: courses.subject, language: courses.language })
          .from(courses)
          .where(eq(courses.id, set.courseId));
        const [created] = await database
          .insert(courses)
          .values({
            ownerId: userId,
            title: share.title,
            subject: source?.subject ?? "Programming",
            language: source?.language ?? null,
          })
          .returning({ id: courses.id });
        courseId = created!.id;
      }

      const [copy] = await database
        .insert(questionSets)
        .values({
          courseId,
          ownerId: userId,
          title: share.title,
          origin: "shared",
          sharedSetId: share.id,
        })
        .returning({ id: questionSets.id });

      const revisionIds = playable.map((p) => p.revision.id);
      const images = new Map(
        (
          await database
            .select({ link: questionRevisionImages, image: questionImages })
            .from(questionRevisionImages)
            .innerJoin(questionImages, eq(questionImages.id, questionRevisionImages.imageId))
            .where(inArray(questionRevisionImages.questionRevisionId, revisionIds))
        ).map((r) => [r.link.questionRevisionId, r]),
      );
      const hints = await database
        .select()
        .from(approvedHints)
        .where(
          and(
            inArray(approvedHints.questionRevisionId, revisionIds),
            eq(approvedHints.evidenceStatus, "human_reviewed"),
          ),
        );

      for (const [position, { revision }] of playable.entries()) {
        const [question] = await database
          .insert(questions)
          .values({ questionSetId: copy!.id, position })
          .returning({ id: questions.id });

        let image: { imageId: string; alt: string } | null = null;
        const source = images.get(revision.id);
        if (source) {
          const bytes = await storage.get(source.image.storageKey);
          const storageKey = await storage.put(bytes);
          putKeys.push(storageKey);
          const [created] = await database
            .insert(questionImages)
            .values({
              ownerId: userId,
              storageKey,
              mimeType: source.image.mimeType,
              sizeBytes: source.image.sizeBytes,
              sha256: source.image.sha256,
            })
            .returning({ id: questionImages.id });
          image = { imageId: created!.id, alt: source.link.altText };
        }

        const copied = await addRevision(
          database,
          question!.id,
          {
            type: revision.type,
            prompt: revision.prompt,
            codeSnippet: revision.codeSnippet,
            options: revision.options,
            answerKey: revision.answerKey,
            exercise: revision.exercise,
            explanation: revision.explanation,
            origin: revision.origin,
            evidenceStatus: revision.evidenceStatus,
            createdBy: userId,
          },
          { image, sourceLinks: [] },
        );

        const ownHints = hints.filter(
          (h) => h.questionRevisionId === revision.id && h.sourceSegmentIds.length === 0,
        );
        if (ownHints.length > 0) {
          await database.insert(approvedHints).values(
            ownHints.map((h) => ({
              questionRevisionId: copied.id,
              level: h.level,
              text: h.text,
              origin: h.origin,
              evidenceStatus: h.evidenceStatus,
            })),
          );
        }
      }

      return {
        courseId,
        questionSetId: copy!.id,
        questionCount: playable.length,
        alreadyJoined: false,
      };
    });
  } catch (error) {
    await Promise.all(putKeys.map((key) => storage.delete(key).catch(() => undefined)));
    throw error;
  }
}

async function copyResult(
  db: Database,
  copy: { id: string; courseId: string },
  alreadyJoined: boolean,
): Promise<JoinResult> {
  const count = await db
    .select({ id: questions.id })
    .from(questions)
    .where(eq(questions.questionSetId, copy.id));
  return {
    courseId: copy.courseId,
    questionSetId: copy.id,
    questionCount: count.length,
    alreadyJoined,
  };
}
