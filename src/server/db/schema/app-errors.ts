import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Crashes, grouped: one row per distinct error, with how often and when. It holds no user id, no
 * request body and no answers, so it is not part of anyone's account data.
 */
export const appErrors = pgTable(
  "app_errors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Hash of the source, name, message and route: the same crash lands on the same row. */
    fingerprint: text("fingerprint").notNull().unique(),
    source: text("source", { enum: ["browser", "server"] }).notNull(),
    name: text("name").notNull(),
    message: text("message").notNull(),
    /** Code locations only, from the latest time it happened. */
    stack: text("stack"),
    /** The page or API route, with ids replaced. */
    route: text("route"),
    /** The latest browser, e.g. "Safari 19 on iOS". Null for server errors. */
    browser: text("browser"),
    /** The deployed commit it last happened on, when the host says. */
    release: text("release"),
    count: integer("count").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("app_errors_last_seen_idx").on(t.lastSeenAt),
    check("app_errors_count_positive", sql`${t.count} > 0`),
  ],
);
