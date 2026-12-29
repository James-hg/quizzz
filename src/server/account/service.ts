import "server-only";
import { verifyPassword } from "better-auth/crypto";
import { and, eq, sql } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import type { Database } from "@/server/db";
import { account, pendingFileDeletions, user } from "@/server/db/schema";
import { ApiError, forbidden } from "@/server/http/errors";
import { getStorage, type StorageAdapter } from "@/server/storage";
import { StorageKeyError } from "@/server/storage/types";
import { OWNED_TABLES } from "./tables";

type Row = Record<string, unknown>;

async function rowsOf(db: Database, query: ReturnType<typeof sql>): Promise<Row[]> {
  const result = await db.execute(query);
  return (Array.isArray(result) ? result : (result as unknown as { rows: Row[] }).rows) as Row[];
}

const identifier = (name: string) => sql.identifier(name);

async function storageKeys(db: Database, userId: string): Promise<string[]> {
  const rows = await rowsOf(
    db,
    sql`select storage_key from source_documents
          where owner_id = ${userId} and file_removed_at is null
        union select storage_key from question_images where owner_id = ${userId}`,
  );
  return rows.map((r) => r.storage_key as string);
}

/**
 * Everything the user's account holds, as a ZIP: one JSON file per table and the stored files
 * (uploaded sources and images). Credentials are left out.
 */
export async function exportAccount(
  db: Database,
  userId: string,
  storage: StorageAdapter = getStorage(),
): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (const { table, where, secret = [] } of OWNED_TABLES) {
    const rows = await rowsOf(db, sql`select * from ${identifier(table)} where ${where(userId)}`);
    const clean = rows.map((row) =>
      Object.fromEntries(Object.entries(row).filter(([column]) => !secret.includes(column))),
    );
    files[`data/${table}.json`] = strToU8(JSON.stringify(clean, null, 2));
  }
  const missing: string[] = [];
  for (const key of await storageKeys(db, userId)) {
    try {
      files[`files/${key}`] = new Uint8Array(await storage.get(key));
    } catch (error) {
      // One file that cannot be read must not cost the person the rest of their data.
      console.error(`could not export stored file ${key}`, error);
      missing.push(key);
    }
  }
  files["README.txt"] = strToU8(
    [
      "Your Quizzz account data.",
      "data/<table>.json holds your rows; files/<storage_key> holds your uploads and images.",
      "Passwords and sign-in tokens are not included.",
      ...(missing.length ? [`Files that could not be read: ${missing.join(", ")}`] : []),
    ].join("\n"),
  );
  return zipSync(files);
}

/** Deleting an account needs the password again, not only a signed-in browser. */
export async function assertPassword(db: Database, userId: string, password: string) {
  const [credential] = await db
    .select({ hash: account.password })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")));
  if (!credential?.hash || !(await verifyPassword({ hash: credential.hash, password }))) {
    throw forbidden("That password is not right.", "wrong_password");
  }
}

const attempts = new Map<string, number[]>();
const WINDOW_MS = 15 * 60_000;
const MAX_TRIES = 5;

/** A signed-in browser must not be able to guess the password without limit. Per process. */
export function limitPasswordTries(userId: string, now: number = Date.now()) {
  const recent = (attempts.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_TRIES) {
    throw new ApiError(429, "too_many_tries", "Too many tries. Wait a few minutes.");
  }
  attempts.set(userId, [...recent, now]);
}

/**
 * Removes the account and everything it owns in one transaction, then its stored files. Shared
 * copies other people made of its sets are theirs and stay.
 */
export async function deleteAccount(
  db: Database,
  userId: string,
  storage: StorageAdapter = getStorage(),
) {
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const [owner] = await database
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .for("update");
    if (!owner) return;

    const keys = await storageKeys(database, userId);
    if (keys.length) {
      await database
        .insert(pendingFileDeletions)
        .values(keys.map((storageKey) => ({ storageKey })))
        .onConflictDoNothing();
    }
    await database.execute(
      sql`delete from verification where identifier = ${owner.email} or value = ${userId}`,
    );
    for (const { table, where } of OWNED_TABLES) {
      // Questions point at their current revision; let go of it before removing revisions.
      if (table === "question_revisions") {
        await database.execute(
          sql`update questions set current_revision_id = null
              where question_set_id in (select id from question_sets where owner_id = ${userId})`,
        );
      }
      await database.execute(sql`delete from ${identifier(table)} where ${where(userId)}`);
    }
  });
  await drainFileDeletions(db, storage);
}

/** Removes queued files. A file that fails stays queued for the next run. */
export async function drainFileDeletions(db: Database, storage: StorageAdapter = getStorage()) {
  const queued = await db.select().from(pendingFileDeletions);
  for (const { storageKey } of queued) {
    try {
      await storage.delete(storageKey);
    } catch (error) {
      console.error(`could not delete stored file ${storageKey}`, error);
      // Nothing can be stored under a key the storage rejects, so there is nothing to retry.
      if (!(error instanceof StorageKeyError)) continue;
    }
    await db.delete(pendingFileDeletions).where(eq(pendingFileDeletions.storageKey, storageKey));
  }
}
