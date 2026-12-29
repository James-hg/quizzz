import { expect, test, type Page } from "@playwright/test";
import { api, createCourse, createSet, post, signUp } from "./helpers";

const CHOICES = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"];

/** The choices on screen, top to bottom. */
const shown = (page: Page) => page.locator("ul.options li").allInnerTexts();

test("choices keep their order through a reload, and the review matches", async ({ page }) => {
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [
    {
      type: "mcq_single",
      prompt: "Which word starts with c?",
      options: CHOICES.map((text, i) => ({ id: `o${i}`, text })),
      correctOptionIds: ["o2"],
    },
  ]);
  const { session } = await post<{ session: { id: string } }>(page, "/api/sessions", {
    questionSetId: setId,
    mode: "quiz",
    revealMode: "end",
  });
  await page.goto(`/question-sets/${setId}/play/${session.id}`);
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();
  const before = await shown(page);
  expect([...before].sort()).toEqual(CHOICES);

  await page.reload();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();
  expect(await shown(page)).toEqual(before);

  await page.getByLabel("charlie").check();
  await page.getByRole("button", { name: "Submit answer" }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Finish session" }).click();

  const review = page.getByRole("list", { name: "Answers" });
  await expect(review).toContainText("Your answer: charlie");
  await expect(review).toContainText("Correct answer: charlie");
  const done = await api<{
    session: { items: { question: { options: { text: string }[] } }[] };
  }>(page, "GET", `/api/sessions/${session.id}`);
  expect(done.session.items[0]!.question.options.map((o) => o.text)).toEqual(before);
});
