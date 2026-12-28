import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
// Relative on purpose: drizzle-kit loads this file without the @/ path alias.
import { FEEDBACK_KINDS, FEEDBACK_STATUSES } from "../../../lib/schemas/feedback";
import { user } from "./auth";

/** What a student told the person who runs the app, and the answer they got. */
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    kind: text("kind", { enum: FEEDBACK_KINDS }).notNull(),
    message: text("message").notNull(),
    mayEmail: boolean("may_email").notNull().default(false),
    /** The page they came from, with ids replaced. Null when they left it out. */
    page: text("page"),
    browser: text("browser"),
    release: text("release"),
    status: text("status", { enum: FEEDBACK_STATUSES }).notNull().default("new"),
    reply: text("reply"),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    clientKey: uuid("client_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("feedback_user_client_key_uq").on(t.userId, t.clientKey),
    index("feedback_user_created_idx").on(t.userId, t.createdAt),
    check("feedback_kind_chk", sql`${t.kind} in ('broken', 'confusing', 'idea', 'like')`),
    check("feedback_status_chk", sql`${t.status} in ('new', 'seen', 'planned', 'done')`),
    check("feedback_message_chk", sql`char_length(${t.message}) between 1 and 2000`),
  ],
);
