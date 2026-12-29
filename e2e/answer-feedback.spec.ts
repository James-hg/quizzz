import { expect, test } from "@playwright/test";
import {
  createCourse,
  createSet,
  expectNoSeriousViolations,
  expectNoSidewaysScroll,
  post,
  signUp,
} from "./helpers";

/** A long line with nowhere to wrap, so a narrow screen is really tested. */
const LONG = "x".repeat(300);

const outputQuestion = {
  type: "output_prediction",
  prompt: "What does this print?",
  codeSnippet: "print('first')\nprint('second')",
  accepted: [`first\n${LONG}second`],
};

test("a wrong answer says what was wrong, on a narrow screen too", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [outputQuestion]);
  await page.goto(`/question-sets/${setId}/edit`);
  await page.getByRole("button", { name: "Practice this set" }).click();

  await page.getByLabel("What does it print?").fill(`first\n${LONG}third`);
  await page.getByRole("button", { name: "Submit answer" }).click();

  await expect(page.getByText("Line 2 is the first line that differs.")).toBeVisible();
  await expect(page.getByRole("definition").first()).toContainText("second");
  await expectNoSeriousViolations(page, "feedback");
  await expectNoSidewaysScroll(page, "feedback");
});

test("the results review keeps the lines and indentation of answers", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [outputQuestion]);
  const { session } = await post<{ session: { id: string } }>(page, "/api/sessions", {
    questionSetId: setId,
    mode: "quiz",
    revealMode: "end",
  });
  await page.goto(`/question-sets/${setId}/play/${session.id}`);
  await page.getByLabel("What does it print?").fill("first\n    third");
  await page.getByRole("button", { name: "Submit answer" }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Finish session" }).click();

  // `innerText` is what is laid out: collapsed lines would come back joined by spaces.
  const blocks = page.getByRole("list", { name: "Answers" }).locator("pre.code");
  await expect(blocks).toHaveCount(3); // the question's code, your answer, the correct one
  expect(await blocks.nth(1).innerText()).toBe("first\n    third");
  expect(await blocks.nth(2).innerText()).toBe(`first\n${LONG}second`);
  await expectNoSeriousViolations(page, "review");
  await expectNoSidewaysScroll(page, "review");
});
