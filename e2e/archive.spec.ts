import { expect, test, type Page } from "@playwright/test";
import {
  createCourse,
  expectNoSeriousViolations,
  expectNoSidewaysScroll,
  expectTouchTargets,
  post,
  seedSet,
  signUp,
} from "./helpers";

const confirm = (page: Page, name: string) => page.getByRole("button", { name }).click();

test("archive a set and a course, find them under Archived, and restore them", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signUp(page);
  const { courseId, setId } = await seedSet(page);
  await post(page, `/api/question-sets/${setId}/share`, {});
  const { session } = await post<{ session: { id: string } }>(page, "/api/sessions", {
    questionSetId: setId,
    mode: "quiz",
  });

  await page.goto(`/question-sets/${setId}/edit`);
  await page.getByText("Set settings").click();
  await page.getByRole("button", { name: "Archive question set" }).click();
  await expect(page.getByText(/This set is shared: its link stops taking new/)).toBeVisible();
  await confirm(page, "Yes, archive");
  await expect(page.getByText("This question set is archived.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Practice this set" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Resume" })).toBeVisible();
  await expectNoSidewaysScroll(page, "archived set");

  await page.goto(`/courses/${courseId}`);
  await expect(page.getByText("No question sets yet.")).toBeVisible();
  await page.getByRole("link", { name: "Archived sets (1)" }).click();
  await expect(page.getByRole("heading", { name: "Archived", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Resume" })).toHaveAttribute(
    "href",
    `/question-sets/${setId}/play/${session.id}`,
  );
  await expectNoSeriousViolations(page, "/archived");
  await expectNoSidewaysScroll(page, "/archived");
  await expectTouchTargets(page, "/archived");
  await page.getByRole("button", { name: "Restore Lists and loops" }).click();
  await expect(page.getByText("Nothing is archived.")).toBeVisible();

  await page.goto(`/courses/${courseId}`);
  await page.getByText("Course settings").click();
  await page.getByRole("button", { name: "Archive course" }).click();
  await expect(page.getByText(/leave your home page and Today/)).toBeVisible();
  await confirm(page, "Yes, archive");
  await expect(page.getByText("This course is archived.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Import from a document" })).toBeHidden();
  await expect(page.getByRole("button", { name: /^Practice/ })).toHaveCount(0);

  await page.goto("/");
  await expect(page.getByRole("link", { name: /Intro to programming/ })).toHaveCount(0);
  await expect(page.getByText("Lists and loops")).toHaveCount(0);
  await page.getByRole("link", { name: "Archived (1)" }).click();
  await page.getByRole("button", { name: "Restore Intro to programming" }).click();
  await expect(page.getByText("Nothing is archived.")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("link", { name: /Intro to programming/ }).first()).toBeVisible();
});

async function upload(page: Page, courseId: string) {
  await page.goto(`/courses/${courseId}/import`);
  await page.locator("input[type=file]").setInputFiles({
    name: "quiz.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Week 1\n\n1. What is len([1, 2])?\n\n- 1\n- **2**\n- 3\n"),
  });
  await page.getByRole("button", { name: /upload|import/i }).click();
  await expect(page.getByRole("heading", { name: "Review import" })).toBeVisible();
}

test("delete an unpublished import, and remove the file of a published one", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signUp(page);
  const courseId = await createCourse(page);

  await upload(page, courseId);
  await page.getByRole("button", { name: "Delete this import" }).click();
  await expect(page.getByText(/This cannot be undone/)).toBeVisible();
  await expectNoSidewaysScroll(page, "confirm delete");
  await confirm(page, "Yes, delete it");
  await expect(page).toHaveURL(`/courses/${courseId}`);
  await expect(page.getByText("Nothing imported yet.")).toBeVisible();

  await upload(page, courseId);
  const review = page.url();
  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await page.getByRole("button", { name: /^Publish/ }).click();
  await expect(page.getByText(/Published 1 question/)).toBeVisible();
  // The control follows the publish without a reload.
  await page.getByRole("button", { name: "Remove the uploaded file" }).click();
  await expect(page.getByText(/source passages will no longer open/)).toBeVisible();
  await confirm(page, "Yes, remove the file");
  await expect(page.getByText("The uploaded file was removed.")).toBeVisible();
  await expectNoSeriousViolations(page, review);
  await expectNoSidewaysScroll(page, review);

  await page.reload();
  await expect(page.getByText("The uploaded file was removed.")).toBeVisible();
  await page.goto(`/courses/${courseId}`);
  await expect(page.getByText("· file removed")).toBeVisible();
});
