import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { withTestTransaction } from "@/test/db";
import { addRevision } from "./repositories/questions";
import { courses, questionRevisions, questionSets, questions, user } from "./schema";

const tx = withTestTransaction();

async function question() {
  const db = tx();
  const [owner] = await db
    .insert(user)
    .values({ name: "Test", email: `${randomUUID()}@example.test` })
    .returning();
  const [course] = await db
    .insert(courses)
    .values({ ownerId: owner!.id, title: "CS 101", subject: "Intro", language: "python" })
    .returning();
  const [set] = await db
    .insert(questionSets)
    .values({ courseId: course!.id, ownerId: owner!.id, title: "Week 1", origin: "manual" })
    .returning();
  const [q] = await db
    .insert(questions)
    .values({ questionSetId: set!.id, position: 0 })
    .returning();
  return q!;
}

const mcq = {
  type: "mcq_single" as const,
  prompt: "What does len([1, 2]) return?",
  options: [
    { id: "a", text: "1" },
    { id: "b", text: "2" },
  ],
  answerKey: { kind: "options" as const, correctOptionIds: ["b"] },
  origin: "original" as const,
};

describe("question_revisions.exercise", () => {
  it("stores null for types without exercise content", async () => {
    const q = await question();
    const revision = await addRevision(tx(), q.id, { ...mcq, exercise: null, answerNotes: null });
    const [row] = await tx()
      .select({ exercise: questionRevisions.exercise })
      .from(questionRevisions)
      .where(eq(questionRevisions.id, revision.id));
    expect(row!.exercise).toBeNull();
  });

  it("refuses exercise content the type does not define", async () => {
    const q = await question();
    // Multiple choice has no exercise content, so anything here is a bug, not data to keep.
    await expect(
      addRevision(tx(), q.id, { ...mcq, exercise: { lines: ["print(1)"] }, answerNotes: null }),
    ).rejects.toThrow();
  });
});
