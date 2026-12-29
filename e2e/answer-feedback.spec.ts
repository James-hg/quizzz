import { expect, test } from "@playwright/test";
import {
  createCourse,
  createSet,
  expectNoSeriousViolations,
  expectNoSidewaysScroll,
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
