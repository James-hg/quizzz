import "server-only";
import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import {
  FEEDBACK_PER_DAY,
  type FeedbackInput,
  type FeedbackKind,
  type FeedbackStatus,
} from "@/lib/schemas/feedback";
import { describeBrowser, describeRoute } from "@/server/app-errors/describe";
import type { Database } from "@/server/db";
import { feedback, user } from "@/server/db/schema";
import { ApiError } from "@/server/http/errors";
import { localDate, startOfLocalDay } from "@/server/scheduler/dates";

/** What the student sees of their own message. */
const ownFields = {
  id: feedback.id,
  kind: feedback.kind,
  message: feedback.message,
  page: feedback.page,
  status: feedback.status,
  reply: feedback.reply,
  createdAt: feedback.createdAt,
};

/**
 * Stores one message. The same `clientKey` again returns the first one, and a student may send
 * `FEEDBACK_PER_DAY` a day, counted in their own timezone. Their row is locked while counting,
 * so two requests at once cannot both take the last place.
 */
export async function sendFeedback(
  db: Database,
  sender: { id: string; timezone: string },
  input: FeedbackInput,
  userAgent: string | null,
  now: Date = new Date(),
) {
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await database
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, sender.id))
      .for("no key update");

    const [sent] = await database
      .select(ownFields)
      .from(feedback)
      .where(and(eq(feedback.userId, sender.id), eq(feedback.clientKey, input.clientKey)));
    if (sent) return { feedback: sent, created: false };

    const since = startOfLocalDay(localDate(now, sender.timezone), sender.timezone);
    const [today] = await database
      .select({ total: count() })
      .from(feedback)
      .where(and(eq(feedback.userId, sender.id), gte(feedback.createdAt, since)));
    if (today!.total >= FEEDBACK_PER_DAY) {
      throw new ApiError(
        429,
        "feedback_limit",
        `You have sent ${FEEDBACK_PER_DAY} messages today. You can send more tomorrow.`,
      );
    }

    const [made] = await database
      .insert(feedback)
      .values({
        userId: sender.id,
        kind: input.kind,
        message: input.message,
        mayEmail: input.mayEmail,
        page: input.page ? describeRoute(input.page) : null,
        browser: describeBrowser(userAgent),
        release: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
        clientKey: input.clientKey,
        createdAt: now,
      })
      .returning(ownFields);
    return { feedback: made!, created: true };
  });
}

/** The student's own messages, newest first. */
export async function listOwnFeedback(db: Database, userId: string) {
  return db
    .select(ownFields)
    .from(feedback)
    .where(eq(feedback.userId, userId))
    .orderBy(desc(feedback.createdAt), desc(feedback.id));
}

/**
 * Everything, for the person who runs the app (`npm run feedback`). The email address is read
 * only for messages whose sender ticked "You may email me".
 */
export async function listAllFeedback(
  db: Database,
  filter: { status?: FeedbackStatus; kind?: FeedbackKind; limit: number },
) {
  return db
    .select({
      id: feedback.id,
      kind: feedback.kind,
      message: feedback.message,
      page: feedback.page,
      browser: feedback.browser,
      release: feedback.release,
      status: feedback.status,
      reply: feedback.reply,
      createdAt: feedback.createdAt,
      email: sql<string | null>`case when ${feedback.mayEmail} then ${user.email} end`,
    })
    .from(feedback)
    .innerJoin(user, eq(user.id, feedback.userId))
    .where(
      and(
        filter.status ? eq(feedback.status, filter.status) : undefined,
        filter.kind ? eq(feedback.kind, filter.kind) : undefined,
      ),
    )
    .orderBy(desc(feedback.createdAt), desc(feedback.id))
    .limit(filter.limit);
}

/** Says whether there was such a message. */
export async function setFeedbackStatus(db: Database, id: string, status: FeedbackStatus) {
  const rows = await db
    .update(feedback)
    .set({ status })
    .where(eq(feedback.id, id))
    .returning({ id: feedback.id });
  return rows.length > 0;
}

/** Replaces any earlier reply. A new message is also marked seen. */
export async function replyToFeedback(db: Database, id: string, reply: string) {
  const rows = await db
    .update(feedback)
    .set({
      reply,
      repliedAt: new Date(),
      status: sql`case when ${feedback.status} = 'new' then 'seen' else ${feedback.status} end`,
    })
    .where(eq(feedback.id, id))
    .returning({ id: feedback.id });
  return rows.length > 0;
}
