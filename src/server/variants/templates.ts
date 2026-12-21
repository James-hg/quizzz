import "server-only";
import { eq } from "drizzle-orm";
import type { Database } from "@/server/db";
import { variantTemplates } from "@/server/db/schema";

export async function hasTemplate(db: Database, questionId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: variantTemplates.id })
    .from(variantTemplates)
    .where(eq(variantTemplates.questionId, questionId));
  return Boolean(row);
}
