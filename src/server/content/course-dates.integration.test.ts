import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as coursePatch } from "@/app/api/courses/[courseId]/route";
import { POST as coursesPost } from "@/app/api/courses/route";
import { getDb } from "@/server/db";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

const db = getDb();
let alice: TestUser;

beforeAll(async () => {
  alice = await signUpUser(db);
});
afterAll(async () => {
  await deleteUsers(db, [alice.id]);
});

const create = (examDate: unknown) =>
  call(coursesPost, "/api/courses", alice, { body: { title: "CS", subject: "S", examDate } });
const update = (courseId: string, examDate: unknown) =>
  call(coursePatch, "/api/x", alice, {
    method: "PATCH",
    body: { examDate },
    params: { courseId },
  });

const IMPOSSIBLE = ["2027-02-31", "2027-02-29", "2027-04-31", "2027-13-01", "0000-01-01"];

describe("exam dates", () => {
  it.each(IMPOSSIBLE)("refuses %s on create and update", async (examDate) => {
    const made = await create(null);
    for (const res of [await create(examDate), await update(made.body.course.id, examDate)]) {
      expect(res.status, res.text).toBe(400);
      expect(res.body.error.code).toBe("validation_error");
      expect(res.body.error.message).toContain("examDate: must be a real date");
    }
  });

  it("accepts a leap day on create and update", async () => {
    const made = await create("2028-02-29");
    expect(made.status, made.text).toBe(201);
    expect(made.body.course.examDate).toBe("2028-02-29");
    const res = await update(made.body.course.id, "2032-02-29");
    expect(res.status, res.text).toBe(200);
    expect(res.body.course.examDate).toBe("2032-02-29");
  });
});
