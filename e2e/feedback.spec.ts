import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import {
  createCourse,
  expectNoSeriousViolations,
  expectNoSidewaysScroll,
  signUp,
  tabTo,
} from "./helpers";

/** `npm run feedback` against the database the app under test uses. */
const owner = (...args: string[]) =>
  execFileSync("npm", ["run", "-s", "feedback", "--", ...args], {
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
    encoding: "utf8",
  });

test("send feedback by keyboard, and see the owner's status and reply", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { email } = await signUp(page, "A rather long display name for a phone");
  const courseId = await createCourse(page);

  await page.goto(`/courses/${courseId}`);
  await page.getByRole("link", { name: "Feedback" }).click();
  await expect(page.getByRole("heading", { name: "Feedback", level: 1 })).toBeVisible();
  await expect(page.getByText("/courses/[id]")).toBeVisible();
  await expectNoSidewaysScroll(page, "/feedback");

  const text = `The timer is confusing ${Date.now()}`;
  await tabTo(page, "Something is broken");
  await page.keyboard.press("ArrowDown");
  await tabTo(page, "Your message");
  await page.keyboard.type(text);
  await tabTo(page, "Send");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Sent. Thank you.")).toBeVisible();
  const card = page.getByRole("article").filter({ hasText: text });
  await expect(card).toContainText("Something is confusing");
  await expect(card).toContainText("New");
  await expect(card).toContainText("/courses/[id]");
  await expectNoSeriousViolations(page, "/feedback");
  await expectNoSidewaysScroll(page, "/feedback");

  // Newest first, so this message is the first one listed.
  const listed = owner("--status", "new");
  expect(listed).toContain(text);
  expect(listed).not.toContain(email);
  const id = /id ([0-9a-f-]{36})/.exec(listed.slice(listed.indexOf(text)))![1]!;
  expect(owner("--set", id, "planned")).toContain("Marked planned.");
  expect(owner("--reply", id, "We will label the timer.")).toContain("Reply saved.");

  await page.reload();
  await expect(card).toContainText("Planned");
  await expect(card).toContainText("We will label the timer.");
});
