import { expect, test } from "@playwright/test";
import {
  expectNoSeriousViolations,
  expectNoSidewaysScroll,
  expectTouchTargets,
  PASSWORD,
  post,
  seedSet,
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

test("reduce motion is remembered", async ({ page }) => {
  await signUp(page);
  await page.goto("/settings");
  await page.getByRole("checkbox", { name: "Reduce motion" }).check();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Reduce motion" })).toBeChecked();
  await expect(page.locator('[data-motion="reduce"]')).toBeAttached();
});
