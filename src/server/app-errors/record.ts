import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db";
import { appErrors } from "@/server/db/schema";
import { describeBrowser, describeError, describeRoute } from "./describe";

/** Rows kept per source, so a flood of made-up errors cannot fill the database. */
export const MAX_GROUPS = 500;
const KEEP_DAYS = 90;
/** A failing request waits at most this long for its error to be written down. */
const MAX_WAIT_MS = 2000;

type Report = {
  source: "browser" | "server";
  error: unknown;
  route?: string | null;
  userAgent?: string | null;
};

export async function recordError(db: Database, report: Report): Promise<void> {
  const { source } = report;
  const { name, message, stack } = describeError(report.error);
  const route = report.route ? describeRoute(report.route) : null;
  // Numbers often differ between two cases of the same crash.
  const same = JSON.stringify([source, name, message.replace(/\d+/g, "N"), route]);
  const latest = {
    stack,
    browser: describeBrowser(report.userAgent ?? null),
    release: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
  };
  const [row] = await db
    .insert(appErrors)
    .values({
      fingerprint: createHash("sha256").update(same).digest("hex"),
      source,
      name,
      message,
      route,
      ...latest,
    })
    .onConflictDoUpdate({
      target: appErrors.fingerprint,
      set: { ...latest, count: sql`${appErrors.count} + 1`, lastSeenAt: sql`now()` },
    })
    .returning({ count: appErrors.count });
  // Tidy only when the list grew.
  if (row?.count === 1) await tidy(db, source);
}

async function tidy(db: Database, source: Report["source"]) {
  await db
    .delete(appErrors)
    .where(lt(appErrors.lastSeenAt, sql`now() - make_interval(days => ${KEEP_DAYS})`));
  const extra = db
    .select({ id: appErrors.id })
    .from(appErrors)
    .where(eq(appErrors.source, source))
    .orderBy(desc(appErrors.lastSeenAt))
    .offset(MAX_GROUPS);
  await db.delete(appErrors).where(and(eq(appErrors.source, source), inArray(appErrors.id, extra)));
}

/**
 * Writes down a server error. It never throws and never waits long: reporting a problem must not
 * become another one. The caller still logs the error, which is all there is if the database is
 * what failed.
 */
export async function recordServerError(error: unknown, route?: string | null): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, MAX_WAIT_MS);
  });
  try {
    const written = recordError(getDb(), { source: "server", error, route });
    written.catch(() => {}); // It may still fail after the wait is over.
    await Promise.race([written, limit]);
  } catch {
    // Nothing more to do: the error is in the server log.
  } finally {
    clearTimeout(timer);
  }
}

const recent = new Map<string, number[]>();
const WINDOW_MS = 60 * 60_000;
export const MAX_PER_HOUR = 30;

/** Whether this person's browser may report another error now. Counted per server process. */
export function mayReport(userId: string, now: number = Date.now()): boolean {
  for (const [id, times] of recent) {
    if (now - times.at(-1)! >= WINDOW_MS) recent.delete(id);
  }
  const times = (recent.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (times.length >= MAX_PER_HOUR) return false;
  recent.set(userId, [...times, now]);
  return true;
}
