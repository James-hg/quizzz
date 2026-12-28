import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  api,
  choiceQuestion,
  expectNoSeriousViolations,
  expectNoSidewaysScroll,
  expectTouchTargets,
  PASSWORD,
  post,
  seedSet,
  shortQuestion,
  signUp,
  tabTo,
} from "./helpers";

test("sign-in and sign-up pages", async ({ page }) => {
  for (const path of ["/sign-in", "/sign-up"]) {
    await page.goto(path);
    await expectNoSeriousViolations(page, path);
  }
});

for (const width of [1280, 414, 360]) {
  test(`core pages at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signUp(page);
    const { courseId, setId } = await seedSet(page);
    const { session } = await post<{ session: { id: string } }>(page, "/api/sessions", {
      questionSetId: setId,
      mode: "quiz",
    });
    const pages = [
      "/",
      "/settings",
      "/try",
      "/feedback",
      `/courses/${courseId}`,
      `/courses/${courseId}/progress`,
      `/courses/${courseId}/review`,
      `/courses/${courseId}/import`,
      `/courses/${courseId}/topics`,
      `/question-sets/${setId}/edit`,
      `/question-sets/${setId}/play/${session.id}`,
    ];
    for (const path of pages) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("h1").first()).toBeVisible();
      await expectNoSeriousViolations(page, path);
      await expectNoSidewaysScroll(page, path);
      if (width < 600) await expectTouchTargets(page, path);
    }
  });
}

/** One word of `length` characters, which nothing can break at a space. */
const word = (length: number) => "Unbreakable".repeat(20).slice(0, length);

test("very long words wrap instead of widening the page", async ({ page }) => {
  test.setTimeout(150_000);
  await signUp(page);
  await api(page, "PATCH", "/api/me", { displayName: word(80) });
  const { course } = await post<{ course: { id: string } }>(page, "/api/courses", {
    title: word(118),
    subject: word(118),
    language: "python",
  });
  const { questionSet } = await post<{ questionSet: { id: string } }>(
    page,
    `/api/courses/${course.id}/question-sets`,
    { title: word(118) },
  );
  const questions = `/api/question-sets/${questionSet.id}/questions`;
  const longLine = `${word(118)} = "${word(200)}"`;
  const first = await post<{ question: { id: string } }>(page, questions, {
    ...choiceQuestion,
    prompt: word(200),
    codeSnippet: longLine,
    options: [
      { id: "a", text: word(200) },
      { id: "b", text: "short" },
    ],
    explanation: word(200),
  });
  await post(page, questions, { ...shortQuestion, prompt: word(200), accepted: [word(150)] });
  await post(page, `/api/courses/${course.id}/concepts`, {
    name: word(80),
    description: word(200),
  });
  const step = { instruction: word(200), code: longLine, explanation: word(200) };
  await post(page, `/api/questions/${first.question.id}/solutions`, {
    methodLabel: word(80),
    steps: [step, { ...step, dependsOn: [0] }],
  });
  const uploaded = await page.request.post(`/api/courses/${course.id}/imports`, {
    multipart: {
      file: {
        name: `${word(150)}.md`,
        mimeType: "text/markdown",
        buffer: Buffer.from(`# ${word(118)}\n\n1. ${word(150)}?\n\n- ${word(150)}\n- **b**\n`),
      },
    },
    headers: { origin: new URL(test.info().project.use.baseURL!).origin },
  });
  expect(uploaded.status(), await uploaded.text()).toBe(201);
  const draft = ((await uploaded.json()) as { import: { id: string } }).import;
  const { share } = await post<{ share: { code: string } }>(
    page,
    `/api/question-sets/${questionSet.id}/share`,
    {},
  );
  const { session } = await post<{ session: { id: string } }>(page, "/api/sessions", {
    questionSetId: questionSet.id,
    mode: "quiz",
  });

  await post(page, "/api/feedback", {
    kind: "idea",
    message: word(2000),
    clientKey: randomUUID(),
  });

  const paths = [
    "/",
    "/settings",
    // A long path to include, as well as the long message.
    `/feedback?from=/${word(200)}`,
    `/courses/${course.id}`,
    `/courses/${course.id}/progress`,
    `/courses/${course.id}/review`,
    `/courses/${course.id}/import`,
    `/courses/${course.id}/topics`,
    `/imports/${draft.id}`,
    `/question-sets/${questionSet.id}/edit`,
    `/questions/${first.question.id}/solutions`,
    `/questions/${first.question.id}/variants`,
    `/join/${share.code}`,
    `/question-sets/${questionSet.id}/play/${session.id}`,
  ];
  const wraps = async (path: string, width: number) => {
    await expect(page.locator("h1").first()).toBeVisible();
    await expectNoSidewaysScroll(page, `${path} at ${width}px`);
  };
  for (const width of [320, 360, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of paths) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await wraps(path, width);
    }
  }

  // Code keeps its lines and scrolls inside its own box.
  await page.goto(`/question-sets/${questionSet.id}/edit`);
  await page.waitForLoadState("networkidle");
  const code = page.locator("pre.code").first();
  await expect(code).toBeVisible();
  expect(await code.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);

  // The answered question, and the results.
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`/question-sets/${questionSet.id}/play/${session.id}`);
  await page.getByRole("radio").first().check();
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeVisible();
  await wraps("feedback", 320);
  await post(page, `/api/sessions/${session.id}/complete`, {});
  await page.goto(`/sessions/${session.id}`);
  await page.waitForLoadState("networkidle");
  await wraps("results", 320);
});

test("a whole practice run with only the keyboard, on a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const { email } = await signUp(page);
  const { setId } = await seedSet(page);
  await page.context().clearCookies();

  await page.goto("/sign-in");
  await tabTo(page, "Email");
  await page.keyboard.type(email);
  await tabTo(page, "Password");
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Your courses" })).toBeVisible();

  await page.goto(`/question-sets/${setId}/edit`);
  await expect(page.getByRole("button", { name: "Practice this set" })).toBeVisible();
  await tabTo(page, "Practice this set");
  await page.keyboard.press("Enter");

  await expect(page.getByText("What does this print?")).toBeVisible();
  await tabTo(page, /10 20 30|1 2 3/);
  await page.keyboard.press("Space");
  await tabTo(page, "Submit answer");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeVisible();
  await expectNoSeriousViolations(page, "feedback");
  await tabTo(page, "Next");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Which function returns the length of a list?")).toBeVisible();
  // Focus follows to the new question rather than falling back to the top of the page.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.textContent))
    .toContain("Which function returns the length");
  await tabTo(page, "Your answer");
  await page.keyboard.type("len");
  await tabTo(page, "Submit answer");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeVisible();
  await tabTo(page, "Next");
  await page.keyboard.press("Enter");

  await tabTo(page, "Finish session");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Your answers", exact: true })).toBeVisible();
  await expectNoSeriousViolations(page, "results");
  await expectNoSidewaysScroll(page, "results");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`an excluded question looks set apart and stays readable, ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await signUp(page);
    const { setId, ids } = await seedSet(page);
    await post(page, `/api/questions/${ids[0]}/exclude`, {});
    await page.goto(`/question-sets/${setId}/edit`);
    const card = (number: number) => page.getByRole("article", { name: `Question ${number}` });
    await expect(card(1).getByText("Excluded", { exact: true })).toBeVisible();
    await expectNoSeriousViolations(page, `excluded question, ${colorScheme}`);
    // Set apart by its border and background, not by fading what is written on it.
    await expect(card(1)).toHaveCSS("opacity", "1");
    await expect(card(1)).toHaveCSS("border-top-style", "dashed");
    const background = (number: number) =>
      card(number).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await background(1)).not.toBe(await background(2));
  });
}

test("reduce motion is remembered", async ({ page }) => {
  await signUp(page);
  await page.goto("/settings");
  await page.getByRole("checkbox", { name: "Reduce motion" }).check();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Reduce motion" })).toBeChecked();
  await expect(page.locator('[data-motion="reduce"]')).toBeAttached();
});
