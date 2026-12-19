import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as imageGet } from "@/app/api/images/[imageId]/route";
import {
  DELETE as shareDelete,
  GET as shareGet,
  POST as sharePost,
} from "@/app/api/question-sets/[setId]/share/route";
import { GET as previewGet } from "@/app/api/shared/[code]/route";
import { POST as joinPost } from "@/app/api/shared/[code]/join/route";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet, deleteQuestionSet } from "@/server/content/question-sets";
import { createQuestion, setQuestionStatus, updateQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import {
  approvedHints,
  courses,
  questionImages,
  questionRevisionImages,
  questionRevisions,
  questionSets,
  questions,
} from "@/server/db/schema";
import { createImage } from "@/server/images/service";
import { getStorage } from "@/server/storage";
import { CODE_LENGTH } from "./service";
import { call } from "@/test/api";
import { PNG_BYTES } from "@/test/images";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

const db = getDb();
let tutor: TestUser;
let student: TestUser;
let other: TestUser;

beforeAll(async () => {
  [tutor, student, other] = [await signUpUser(db), await signUpUser(db), await signUpUser(db)];
});
afterAll(async () => {
  await deleteUsers(db, [tutor.id, student.id, other.id]);
});

const SECRET_HINT = "Think about which end items leave from.";

/** A tutor's set: two playable questions (one with an image and a reviewed hint), one excluded. */
async function tutorSet() {
  const course = await createCourse(db, tutor.id, {
    title: "CMPT 120",
    subject: "Intro programming",
    language: "python",
  });
  const set = await createQuestionSet(db, tutor.id, course.id, "Week 3: lists");
  const image = await createImage(db, getStorage(), tutor.id, PNG_BYTES, 1_000_000);
  const q1 = await createQuestion(
    db,
    tutor.id,
    set.id,
    {
      type: "mcq_single",
      prompt: "Which structure is first-in first-out?",
      options: [
        { id: "a", text: "A stack" },
        { id: "b", text: "A queue" },
      ],
      correctOptionIds: ["b"],
    } as never,
    true,
    { imageId: image.id, alt: "A line of people" },
  );
  const [r1] = await db
    .select({ id: questions.currentRevisionId })
    .from(questions)
    .where(eq(questions.id, q1.id));
  await db.insert(approvedHints).values({
    questionRevisionId: r1!.id!,
    level: "conceptual_hint",
    text: SECRET_HINT,
    origin: "owner",
    evidenceStatus: "human_reviewed",
  });
  const q2 = await createQuestion(
    db,
    tutor.id,
    set.id,
    {
      type: "short_answer",
      prompt: "What does len([1, 2]) return?",
      accepted: ["2"],
    } as never,
    true,
  );
  const q3 = await createQuestion(
    db,
    tutor.id,
    set.id,
    { type: "short_answer", prompt: "Excluded question", accepted: ["x"] } as never,
    true,
  );
  await setQuestionStatus(db, tutor.id, q3.id, "excluded");
  return { course, set, q1, q2, q3 };
}

const status = (setId: string, as: TestUser | null = tutor) =>
  call(shareGet, "/api/x", as, { params: { setId } });
const publish = (setId: string, as: TestUser | null = tutor) =>
  call(sharePost, "/api/x", as, { method: "POST", params: { setId } });
const revoke = (setId: string, as: TestUser | null = tutor) =>
  call(shareDelete, "/api/x", as, { method: "DELETE", params: { setId } });
const preview = (code: string, as: TestUser | null = student) =>
  call(previewGet, "/api/x", as, { params: { code } });
const join = (code: string, body: unknown = { newCourse: true }, as: TestUser | null = student) =>
  call(joinPost, "/api/x", as, { method: "POST", body, params: { code } });

async function copyOf(setId: string) {
  return db
    .select({ question: questions, revision: questionRevisions })
    .from(questions)
    .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
    .where(eq(questions.questionSetId, setId))
    .orderBy(questions.position);
}

describe("publishing", () => {
  it("gives a long random code, and says how many questions are shared and left out", async () => {
    const { set } = await tutorSet();
    expect((await status(set.id)).body).toEqual({ share: null, sharedCount: 2, leftOutCount: 1 });
    const first = await publish(set.id);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ sharedCount: 2, leftOutCount: 1 });
    const { code, path, title } = first.body.share;
    expect(code).toMatch(new RegExp(`^[23456789a-hjkmnp-z]{${CODE_LENGTH}}$`));
    expect(path).toBe(`/join/${code}`);
    expect(title).toBe("Week 3: lists");
    // Publishing again keeps the same code.
    expect((await publish(set.id)).body.share.code).toBe(code);
  });

  it("refuses a set with nothing playable, and a copy of someone else's share", async () => {
    const { set, q1, q2 } = await tutorSet();
    await setQuestionStatus(db, tutor.id, q1.id, "excluded");
    await setQuestionStatus(db, tutor.id, q2.id, "excluded");
    expect((await publish(set.id)).body.error.code).toBe("nothing_to_share");

    const shared = await tutorSet();
    const code = (await publish(shared.set.id)).body.share.code;
    const copy = (await join(code)).body;
    const again = await publish(copy.questionSetId, student);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("shared_copy");
  });

  it("is only for the set's owner", async () => {
    const { set } = await tutorSet();
    for (const r of [await status(set.id, student), await publish(set.id, student)]) {
      expect(r.status).toBe(404);
    }
    await publish(set.id);
    expect((await revoke(set.id, student)).status).toBe(404);
    expect((await status(set.id)).body.share).not.toBeNull();
    expect((await status(set.id, null)).status).toBe(401);
  });
});

describe("joining", () => {
  it("previews the set without anything about its owner", async () => {
    const { set } = await tutorSet();
    const code = (await publish(set.id)).body.share.code;
    const r = await preview(code.toUpperCase());
    expect(r.body.shared).toEqual({
      title: "Week 3: lists",
      questionCount: 2,
      copy: null,
      own: false,
    });
    expect(r.text).not.toContain(tutor.id);
    expect(r.text).not.toContain(tutor.email);
    expect((await preview(code, tutor)).body.shared.own).toBe(true);
    expect((await preview("zzzzzzzzzzzz")).status).toBe(404);
    expect((await preview("short")).status).toBe(404);
    expect((await preview(code, null)).status).toBe(401);
  });

  it("copies the playable questions into a new course, with images and reviewed hints", async () => {
    const { set } = await tutorSet();
    const code = (await publish(set.id)).body.share.code;
    const r = await join(code);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ questionCount: 2, alreadyJoined: false });

    const [course] = await db.select().from(courses).where(eq(courses.id, r.body.courseId));
    expect(course).toMatchObject({
      ownerId: student.id,
      title: "Week 3: lists",
      language: "python",
    });
    const [copySet] = await db
      .select()
      .from(questionSets)
      .where(eq(questionSets.id, r.body.questionSetId));
    expect(copySet).toMatchObject({ ownerId: student.id, origin: "shared" });

    const rows = await copyOf(r.body.questionSetId);
    expect(rows.map((x) => x.revision.prompt)).toEqual([
      "Which structure is first-in first-out?",
      "What does len([1, 2]) return?",
    ]);
    expect(rows[0]!.revision.answerKey).toMatchObject({ correctOptionIds: ["b"] });
    expect(rows[0]!.revision.evidenceStatus).toBe("human_reviewed");

    // The image is the student's own copy: a new row and storage key, the same bytes.
    const [link] = await db
      .select({ image: questionImages, alt: questionRevisionImages.altText })
      .from(questionRevisionImages)
      .innerJoin(questionImages, eq(questionImages.id, questionRevisionImages.imageId))
      .where(eq(questionRevisionImages.questionRevisionId, rows[0]!.revision.id));
    expect(link).toMatchObject({ alt: "A line of people", image: { ownerId: student.id } });
    const served = await call(imageGet, "/api/x", student, { params: { imageId: link!.image.id } });
    expect(served.status).toBe(200);
    expect(Buffer.from(served.text, "binary").length).toBeGreaterThan(0);

    const hints = await db
      .select()
      .from(approvedHints)
      .where(eq(approvedHints.questionRevisionId, rows[0]!.revision.id));
    expect(hints.map((h) => h.text)).toEqual([SECRET_HINT]);
  });

  it("makes one copy however often a student joins, and can go into an existing course", async () => {
    const { set } = await tutorSet();
    const code = (await publish(set.id)).body.share.code;
    const own = await createCourse(db, student.id, { title: "Mine", subject: "CS" });
    const first = await join(code, { courseId: own.id });
    expect(first.status).toBe(201);
    expect(first.body.courseId).toBe(own.id);
    const again = await join(code);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({
      questionSetId: first.body.questionSetId,
      courseId: own.id,
      alreadyJoined: true,
    });
    const copies = await db.select().from(questionSets).where(eq(questionSets.ownerId, student.id));
    expect(copies.filter((c) => c.id === first.body.questionSetId)).toHaveLength(1);
    expect((await preview(code)).body.shared.copy).toEqual({
      courseId: own.id,
      questionSetId: first.body.questionSetId,
    });

    // After deleting the copy, joining again makes a fresh one.
    await deleteQuestionSet(db, student.id, first.body.questionSetId);
    const fresh = await join(code, { courseId: own.id });
    expect(fresh.status).toBe(201);
    expect(fresh.body.questionSetId).not.toBe(first.body.questionSetId);
  });

  it("only joins into the student's own course, and not one's own share", async () => {
    const { course, set } = await tutorSet();
    const code = (await publish(set.id)).body.share.code;
    expect((await join(code, { courseId: course.id })).status).toBe(404);
    expect((await join(code, { courseId: course.id, newCourse: true })).status).toBe(400);
    const ownJoin = await join(code, { newCourse: true }, tutor);
    expect(ownJoin.status).toBe(409);
    expect(ownJoin.body.error.code).toBe("own_share");
  });

  it("gives a copy that is fully independent of the original, both ways", async () => {
    const { set, q1 } = await tutorSet();
    const code = (await publish(set.id)).body.share.code;
    const copy = (await join(code)).body;
    await updateQuestion(db, tutor.id, q1.id, { prompt: "Edited by the tutor" } as never);
    const rows = await copyOf(copy.questionSetId);
    expect(rows[0]!.revision.prompt).toBe("Which structure is first-in first-out?");

    await updateQuestion(db, student.id, rows[1]!.question.id, { prompt: "Edited by me" } as never);
    const original = await copyOf(set.id);
    expect(original.map((x) => x.revision.prompt)).toContain("What does len([1, 2]) return?");
    expect(original.map((x) => x.revision.prompt)).not.toContain("Edited by me");
  });
});

describe("revoking", () => {
  it("stops new copies, keeps existing ones, and a new publish gets a new code", async () => {
    const { set } = await tutorSet();
    const code = (await publish(set.id)).body.share.code;
    const copy = (await join(code)).body;

    expect((await revoke(set.id)).status).toBe(204);
    expect((await preview(code)).status).toBe(404);
    expect((await join(code, { newCourse: true }, other)).status).toBe(404);
    expect((await revoke(set.id)).status).toBe(404);
    expect(await copyOf(copy.questionSetId)).toHaveLength(2);
    expect((await status(set.id)).body.share).toBeNull();

    const next = (await publish(set.id)).body.share.code;
    expect(next).not.toBe(code);
    expect((await preview(next)).status).toBe(200);
  });
});

describe("nothing flows back to the owner", () => {
  it("shows the owner no student, no count of students and nothing they did", async () => {
    const { set } = await tutorSet();
    const code = (await publish(set.id)).body.share.code;
    const before = (await status(set.id)).body;
    await join(code);
    await join(code, { newCourse: true }, other);
    const after = await status(set.id);
    expect(after.body).toEqual(before);
    expect(Object.keys(after.body).sort()).toEqual(["leftOutCount", "share", "sharedCount"]);
    for (const user of [student, other]) {
      expect(after.text).not.toContain(user.id);
      expect(after.text).not.toContain(user.email);
    }
  });
});
