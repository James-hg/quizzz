import { expect, test } from "@playwright/test";
import {
  createCourse,
  createSet,
  expectNoSeriousViolations,
  expectNoSidewaysScroll,
  shortQuestion,
  signUp,
  tabTo,
} from "./helpers";

const NOTE = "Lists have no method called size. The built-in function is the one to use.";

test("a note written with the keyboard is shown to whoever gives that answer", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [shortQuestion]);
  await page.goto(`/question-sets/${setId}/edit`);

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Add another accepted answer" }).focus();
  await tabTo(page, "Add a common wrong answer");
  await page.keyboard.press("Enter");
  await page.getByLabel("Wrong answer 1", { exact: true }).focus();
  await page.keyboard.type("size");
  await page.keyboard.press("Tab");
  await page.keyboard.type(NOTE);
  await expectNoSeriousViolations(page, "editor");
  await expectNoSidewaysScroll(page, "editor");
  await tabTo(page, "Save as new revision");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Practice this set" }).click();
  await expect(page.getByLabel("Your answer")).toBeVisible();
  await expect(page.getByText(NOTE)).toHaveCount(0);
  await page.getByLabel("Your answer").fill("size");
  await page.getByRole("button", { name: "Submit answer" }).click();

  await expect(page.getByRole("group", { name: "Note on your answer" })).toContainText(NOTE);
  await expectNoSeriousViolations(page, "feedback with a note");
  await expectNoSidewaysScroll(page, "feedback with a note");
});
