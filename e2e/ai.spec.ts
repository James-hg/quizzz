import { expect, test, type Page } from "@playwright/test";
import {
  api,
  createCourse,
  createSet,
  expectNoSeriousViolations,
  expectNoSidewaysScroll,
  post,
  seedSet,
  shortQuestion,
  signUp,
} from "./helpers";

const FAKE_MODEL = `http://127.0.0.1:${Number(process.env.E2E_PORT ?? 3100) + 2}`;

/** Sets what the stand-in model says next. */
const modelSays = (
  page: Page,
  text: string,
  { status = 200, level }: { status?: number; level?: string } = {},
) => page.request.post(`${FAKE_MODEL}/__reply`, { data: { text, status, level } });

async function startPractice(page: Page) {
  await signUp(page);
  const { setId } = await seedSet(page);
  await page.goto(`/question-sets/${setId}/edit`);
  await page.getByRole("button", { name: "Practice this set" }).click();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();
}

const notice = (page: Page) => page.getByRole("dialog");

test("AI help asks first; declining keeps studying, accepting shows the model's hint", async ({
  page,
}) => {
  await modelSays(page, "Look at what the loop multiplies by.");
  await startPractice(page);
  const hint = page.getByRole("button", { name: "Small hint" });

  await hint.click();
  await expect(notice(page)).toBeVisible();
  await page.getByRole("button", { name: "No thanks, keep studying without AI" }).click();
  await expect(notice(page)).toBeHidden();
  await expect(page.getByText("Look at what the loop multiplies by.")).toBeHidden();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();

  await hint.click();
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await expect(page.getByText("Look at what the loop multiplies by.")).toBeVisible();
  await expect(page.getByText("AI-generated, may be wrong")).toBeVisible();
});

test("a wrong answer can be explained, after the question and in the results", async ({ page }) => {
  // As narrow as the smallest phones, with a word too long to wrap on its own.
  await page.setViewportSize({ width: 320, height: 800 });
  const why = `A list has no method of that name: ${"x".repeat(200)}`;
  await modelSays(page, why);
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [shortQuestion]);
  const { session } = await post<{ session: { id: string } }>(page, "/api/sessions", {
    questionSetId: setId,
    mode: "quiz",
    revealMode: "each",
  });
  await page.goto(`/question-sets/${setId}/play/${session.id}`);
  await page.getByLabel("Your answer").fill("size");
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByText("✗ Not quite")).toBeVisible();

  await page.getByRole("button", { name: "Why was I wrong?" }).click();
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await expect(page.getByText(why)).toBeVisible();
  await expect(page.getByText("AI-generated, may be wrong")).toBeVisible();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page.getByText("Thanks.")).toBeVisible();
  await expectNoSeriousViolations(page, "explanation");
  await expectNoSidewaysScroll(page, "explanation");

  // The stored text is shown again in the results, whatever the model would say now.
  await modelSays(page, "Something else entirely.");
  await post(page, `/api/sessions/${session.id}/complete`, {});
  await page.reload();
  await page.getByRole("button", { name: "Why was I wrong?" }).click();
  await expect(page.getByText(why)).toBeVisible();
  await expect(page.getByRole("button", { name: "Yes", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectNoSidewaysScroll(page, "results");
});

test("a model that writes the solution is not passed on", async ({ page }) => {
  const solution = "def add(a, b):\n    total = a + b\n    return total";
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [
    {
      type: "write_code",
      prompt: "Write add(a, b).",
      language: "python",
      solution,
      tests: [
        { id: "t1", name: "adds", kind: "call", functionName: "add", args: [1, 2], expected: 3 },
      ],
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "e2e" },
    },
  ]);
  const { noticeVersion } = await api<{ noticeVersion: string }>(page, "GET", "/api/ai/consent");
  await post(page, "/api/ai/consent", { noticeVersion, accepted: true });
  const { session } = await post<{
    session: { id: string; items: { questionId: string }[] };
  }>(page, "/api/sessions", { questionSetId: setId, mode: "quiz" });

  const ask = async () => {
    const response = await page.request.post(`/api/sessions/${session.id}/help`, {
      data: { questionId: session.items[0]!.questionId, action: "full_explanation" },
      headers: { origin: new URL(test.info().project.use.baseURL!).origin },
    });
    return response.text();
  };
  // A harmless reply comes through, so what follows is the check refusing and not a broken pipe.
  const level = "full_explanation";
  await modelSays(page, "Add the two numbers and give the result back.", { level });
  expect(await ask()).toContain("Add the two numbers");
  await modelSays(page, `Here it is:\n\n${solution}`, { level });
  expect(await ask()).not.toContain("total = a + b");
});

test("a model that is unavailable leaves practice working", async ({ page }) => {
  await modelSays(page, "", { status: 503 });
  await startPractice(page);
  await page.getByRole("button", { name: "Small hint" }).click();
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("radio", { name: "10 20 30" }).check();
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByText("✓ Correct")).toBeVisible();
});

test("running out of quota pauses AI and leaves practice working", async ({ page }) => {
  await modelSays(page, "", { status: 429 });
  await startPractice(page);
  await page.getByRole("button", { name: "Small hint" }).click();
  await page.getByRole("button", { name: "Accept and continue" }).click();
  // One quota error could be a passing limit; a second one close behind pauses AI for everyone.
  await page.getByRole("button", { name: "Try again" }).click();

  await expect
    .poll(async () => (await api<{ state: string }>(page, "GET", "/api/ai/status")).state)
    .toBe("paused");
  await page.getByRole("radio", { name: "10 20 30" }).check();
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByText("✓ Correct")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText(shortQuestion.prompt)).toBeVisible();
});
