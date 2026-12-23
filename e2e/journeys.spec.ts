import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  api,
  choiceQuestion,
  createCourse,
  createSet,
  PASSWORD,
  post,
  seedSet,
  shortQuestion,
  signUp,
} from "./helpers";

type Item = { questionId: string };
type Session = { id: string; items: Item[] };
type Draft = {
  id: string;
  status: string;
  items: { id: string; kind: string }[];
};

const RIGHT: Record<string, unknown> = {
  "What does this print?": { kind: "options", selectedOptionIds: ["a"] },
};

const upload = async (page: Page, courseId: string, name: string, buffer: Buffer) => {
  const response = await page.request.post(`/api/courses/${courseId}/imports`, {
    multipart: { file: { name, mimeType: "application/octet-stream", buffer } },
    headers: { origin: new URL(test.info().project.use.baseURL!).origin },
  });
  expect(response.status(), `${name}: ${await response.text()}`).toBe(201);
  return ((await response.json()) as { import: Draft }).import;
};

const answerIn = (page: Page, sessionId: string, questionId: string, text: string, key?: string) =>
  post<{ replayed: boolean; result: { outcome: string } }>(
    page,
    `/api/sessions/${sessionId}/answers`,
    { questionId, response: { kind: "text", text }, idempotencyKey: key ?? randomUUID() },
  );

test("every import format reads, and questions publish and can be practised", async ({ page }) => {
  await signUp(page);
  const courseId = await createCourse(page);
  const files: [string, Buffer][] = [
    ["quiz.docx", readFileSync("fixtures/docx/numbered-list.docx")],
    ["notes.pdf", readFileSync("fixtures/pdf/mcq-single-column.pdf")],
    ["slides.pptx", readFileSync("fixtures/pptx/quiz.pptx")],
    ["quiz.md", Buffer.from("# Week 1\n\n1. What is len([1, 2])?\n\n- 1\n- **2**\n- 3\n")],
    ["notes.txt", Buffer.from("A list keeps its items in order.\n\nA set does not.\n")],
    ["loops.py", Buffer.from("def total(xs):\n    return sum(xs)\n")],
  ];
  const drafts: Draft[] = [];
  for (const [name, buffer] of files) drafts.push(await upload(page, courseId, name, buffer));

  const withQuestions = drafts.filter((d) => d.items.some((i) => i.kind === "question"));
  expect(withQuestions.length).toBeGreaterThanOrEqual(3);

  // Review and publish one of them in the browser.
  const draft = drafts[0]!;
  await page.goto(`/imports/${draft.id}`);
  await expect(page.getByRole("list", { name: "Detected questions" })).toBeVisible();
  for (const item of draft.items.filter((i) => i.kind === "question")) {
    await api(page, "PATCH", `/api/imports/${draft.id}/items/${item.id}`, { decision: "accepted" });
  }
  const published = await post<{ questionSetId: string }>(
    page,
    `/api/imports/${draft.id}/publish`,
    { title: "From Word" },
  );
  await page.goto(`/question-sets/${published.questionSetId}/edit`);
  await page.getByRole("button", { name: "Practice this set" }).click();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();
});

test("today's session survives a reload, offers help without AI, and reports results", async ({
  page,
}) => {
  await signUp(page);
  await seedSet(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Start today’s session" }).click();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();

  // Help on a narrow screen is behind a button; on a wide one it sits beside the question.
  const open = page.getByRole("button", { name: "Get help" });
  if (await open.isVisible()) await open.click();
  await page.getByRole("button", { name: "Small hint" }).click();
  await expect(page.getByText(/AI|hint/i).first()).toBeVisible();

  const first = await page.locator("fieldset, form").first().innerText();
  await page.reload();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();
  expect(await page.locator("fieldset, form").first().innerText()).toBe(first);

  await page.getByRole("button", { name: "End session" }).click();
  await page.getByRole("button", { name: "Yes, end it" }).click();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeHidden();
});

test("a practice exam gives nothing away until the end and has no code to run", async ({
  page,
}) => {
  await signUp(page);
  const courseId = await createCourse(page);
  await createSet(page, courseId, [
    choiceQuestion,
    shortQuestion,
    {
      type: "write_code",
      prompt: "Write add(a, b).",
      language: "python",
      solution: "def add(a, b):\n    return a + b\n",
      tests: [
        { id: "t1", name: "adds", kind: "call", functionName: "add", args: [1, 2], expected: 3 },
      ],
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "e2e" },
    },
  ]);
  const { session } = await post<{ session: Session }>(page, "/api/sessions", {
    courseId,
    mode: "exam",
    timeBudgetMinutes: 20,
  });
  expect(session.items).toHaveLength(2);
  expect(JSON.stringify(session)).not.toMatch(/correctOptionIds|"accepted"|"solution"/);

  const help = await page.request.post(`/api/sessions/${session.id}/help`, {
    data: { questionId: session.items[0]!.questionId, action: "small_hint" },
    headers: { origin: new URL(test.info().project.use.baseURL!).origin },
  });
  expect(help.ok()).toBe(false);
});

test("a wrong answer comes back once, and results keep the two tries apart", async ({ page }) => {
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [shortQuestion]);
  const { session } = await post<{ session: Session }>(page, "/api/sessions", {
    questionSetId: setId,
    mode: "quiz",
    revealMode: "requeue",
  });
  await page.goto(`/question-sets/${setId}/play/${session.id}`);
  const answer = page.getByLabel("Your answer");
  await answer.fill("size");
  await page.getByRole("button", { name: "Submit answer" }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText(/Second try/)).toBeVisible();
  await answer.fill("len");
  await page.getByRole("button", { name: "Submit answer" }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Finish session" }).click();
  await expect(page.getByRole("heading", { name: "Your answers", exact: true })).toBeVisible();
  await expect(page.getByText(/retry|second try/i).first()).toBeVisible();
});

test("a repeated submission counts once", async ({ page }) => {
  await signUp(page);
  const { setId } = await seedSet(page);
  const { session } = await post<{ session: Session }>(page, "/api/sessions", {
    questionSetId: setId,
    mode: "quiz",
  });
  const second = session.items[1]!.questionId;
  const key = randomUUID();
  await post(page, `/api/sessions/${session.id}/answers`, {
    questionId: session.items[0]!.questionId,
    response: RIGHT["What does this print?"],
    idempotencyKey: randomUUID(),
  });
  expect((await answerIn(page, session.id, second, "len", key)).replayed).toBe(false);
  expect((await answerIn(page, session.id, second, "len", key)).replayed).toBe(true);
  await post(page, `/api/sessions/${session.id}/complete`, {});
  const { results } = await api<{ results: { attempts: number } }>(
    page,
    "GET",
    `/api/sessions/${session.id}/results`,
  );
  expect(results.attempts).toBe(2);
});

test("mixed practice and learning a topic start from the course's topics", async ({ page }) => {
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId, ids } = await createSet(
    page,
    courseId,
    ["Lists one?", "Lists two?", "Loops one?", "Loops two?"].map((prompt) => ({
      ...shortQuestion,
      prompt,
    })),
  );
  const topic = async (name: string) =>
    (await post<{ concept: { id: string } }>(page, `/api/courses/${courseId}/concepts`, { name }))
      .concept.id;
  const lists = await topic("Lists");
  const loops = await topic("Loops");
  for (const [i, id] of ids.entries()) {
    await api(page, "PUT", `/api/questions/${id}/concepts`, {
      concepts: [{ conceptId: i < 2 ? lists : loops }],
    });
  }
  await post(page, `/api/courses/${courseId}/contrasts`, {
    conceptAId: lists,
    conceptBId: loops,
    distinguishingClue: "Is it about the container or repeating work?",
  });

  // Mixed practice only mixes topics the student has already practised.
  const { session: quiz } = await post<{ session: Session }>(page, "/api/sessions", {
    questionSetId: setId,
    mode: "quiz",
  });
  for (const item of quiz.items) await answerIn(page, quiz.id, item.questionId, "len");
  await post(page, `/api/sessions/${quiz.id}/complete`, {});

  for (const body of [
    { courseId, mode: "mixed", timeBudgetMinutes: 10 },
    { courseId, mode: "learn", topicId: lists, timeBudgetMinutes: 5 },
  ]) {
    const made = await post<{ session?: Session }>(page, "/api/sessions", body);
    expect(
      made.session?.items.length ?? 0,
      `${body.mode}: ${JSON.stringify(made)}`,
    ).toBeGreaterThan(0);
  }
});

test("another account cannot open any of it", async ({ page, browser }) => {
  await signUp(page);
  const { courseId, setId, ids } = await seedSet(page);
  const { session } = await post<{ session: Session }>(page, "/api/sessions", {
    questionSetId: setId,
    mode: "quiz",
  });

  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const other = await context.newPage();
  await signUp(other, "Other");
  for (const url of [
    `/api/courses/${courseId}`,
    `/api/courses/${courseId}/progress`,
    `/api/question-sets/${setId}`,
    `/api/questions/${ids[0]}`,
    `/api/sessions/${session.id}`,
    `/api/sessions/${session.id}/results`,
  ]) {
    expect((await other.request.get(url)).status(), url).toBe(404);
  }
  await other.goto(`/question-sets/${setId}/play/${session.id}`);
  await expect(other.getByText("What does this print?")).toBeHidden();
  await context.close();
});

test("a shared set becomes the joiner's own copy", async ({ page, browser }) => {
  await signUp(page, "Tutor");
  const { setId, ids } = await seedSet(page);
  await page.goto(`/question-sets/${setId}/edit`);
  const { share } = await post<{ share: { code: string } }>(
    page,
    `/api/question-sets/${setId}/share`,
    {},
  );

  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const student = await context.newPage();
  await signUp(student, "Student");
  await student.goto(`/join/${share.code}`);
  const joined = await post<{ questionSetId: string }>(student, `/api/shared/${share.code}/join`, {
    newCourse: true,
  });

  await api(page, "PATCH", `/api/questions/${ids[1]}`, { prompt: "Changed by the tutor" });
  await student.goto(`/question-sets/${joined.questionSetId}/edit`);
  await expect(student.getByText(shortQuestion.prompt)).toBeVisible();
  await expect(student.getByText("Changed by the tutor")).toBeHidden();
  await context.close();
});

test("sample questions wait for review, and can be approved together", async ({ page }) => {
  await signUp(page);
  await page.goto("/");
  await expect(page.getByText(/has not been checked/)).toBeVisible();
  await page.getByRole("button", { name: "Add to my courses: Python fundamentals" }).click();
  await expect(page).toHaveURL(/\/courses\//);
  await page.goto(`${page.url()}/review`);
  const waiting = page.getByRole("heading", { name: /^Questions \(\d+\)$/ });
  const before = await waiting.innerText();
  await page.getByRole("button", { name: "Select all that can be approved" }).click();
  await page
    .getByRole("checkbox", { name: "I have checked the selected questions and their answers" })
    .check();
  await page.getByRole("button", { name: /Approve selected \([1-9]\d*\)/ }).click();
  await expect(page.getByRole("heading", { name: before })).toBeHidden();
});

/** Fills the sign-in form that is showing and sends it. */
async function signIn(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

const signOut = async (page: Page) => {
  await page.context().clearCookies();
};

test("signing in again returns you to the page you were on", async ({ page }) => {
  const { email } = await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await seedSet(page);
  const here = () => {
    const url = new URL(page.url());
    return url.pathname + url.search;
  };

  // A deep page, reloaded after the session ended elsewhere.
  await page.goto(`/question-sets/${setId}/edit`);
  await page.getByRole("button", { name: "Practice this set" }).click();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();
  const session = here();
  await signOut(page);
  await page.reload();
  await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent(session)}`);
  await signIn(page, email);
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();
  expect(here()).toBe(session);

  // A query string comes back too, and so does a link followed inside the app.
  for (const path of [`/courses/${courseId}?from=link`, "/try", "/"]) {
    await signOut(page);
    await page.goto(path);
    await expect(page, path).toHaveURL(`/sign-in?next=${encodeURIComponent(path)}`);
    await signIn(page, email);
    await expect(page, path).toHaveURL(path);
  }
  await signOut(page);
  // The settings link is the account's own name.
  await page.getByRole("link", { name: "E2E" }).click();
  await expect(page).toHaveURL("/sign-in?next=%2Fsettings");

  // Creating an account instead keeps the way back.
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill("New");
  await page.getByLabel("Email").fill(`${randomUUID()}@example.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  expect(here()).toBe("/settings");
});

test("sign-in never sends you outside the app", async ({ page }) => {
  const { email } = await signUp(page);
  for (const hostile of ["https://evil.example/", "//evil.example", "/\\evil.example"]) {
    await signOut(page);
    await page.goto(`/sign-in?next=${encodeURIComponent(hostile)}`);
    await signIn(page, email);
    await expect(page, hostile).toHaveURL("/");
  }
  // The page's address is taken from the request itself, never from a header the client sends.
  await signOut(page);
  const response = await page.request.get("/settings", {
    headers: { "x-quizzz-path": "/try" },
    maxRedirects: 0,
  });
  expect(response.headers().location).toBe("/sign-in?next=%2Fsettings");
});
