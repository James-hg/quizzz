import { expect, test, type Page } from "@playwright/test";
import { choiceQuestion, createCourse, post, seedSet, signUp } from "./helpers";

const WARNING = "Changes that are not saved will be lost. Continue?";

/** Does `action`, and answers the question it must bring up. */
async function answer(page: Page, choice: "stay" | "leave", action: () => Promise<unknown>) {
  const asked = page.waitForEvent("dialog", { timeout: 5000 });
  const done = action();
  const dialog = await asked;
  expect(dialog.message()).toBe(WARNING);
  await (choice === "leave" ? dialog.accept() : dialog.dismiss());
  await done;
}
const stay = (page: Page, action: () => Promise<unknown>) => answer(page, "stay", action);
const leave = (page: Page, action: () => Promise<unknown>) => answer(page, "leave", action);

/** Every dialog from now on, for checking there is none. */
function dialogs(page: Page) {
  const seen: string[] = [];
  page.on("dialog", (dialog) => {
    seen.push(dialog.message());
    void dialog.dismiss();
  });
  return seen;
}

// The browser's own Back and Forward. `page.goBack` waits for a page load that never comes here.
const back = (page: Page) => page.evaluate(() => window.history.back());
const forward = (page: Page) => page.evaluate(() => window.history.forward());

const prompt = (page: Page) => page.getByLabel("Question", { exact: true });

/** Home, then the course, then the set's editor, by links, as a person gets there. */
async function openEditor(page: Page) {
  await signUp(page);
  const seeded = await seedSet(page);
  await page.goto("/");
  await page.getByRole("link", { name: /Intro to programming/ }).click();
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Practice this set" })).toBeVisible();
  return { ...seeded, editor: `/question-sets/${seeded.setId}/edit` };
}

async function editFirstQuestion(page: Page, text: string) {
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await prompt(page).fill(text);
}

test("Back and Forward ask first, and staying leaves the page and the history alone", async ({
  page,
}) => {
  const { courseId, editor } = await openEditor(page);
  // On from the editor and back again, so there is a page in both directions.
  await page.getByRole("link", { name: "Worked solutions" }).first().click();
  await expect(page).toHaveURL(/\/solutions$/);
  await back(page);
  await expect(page).toHaveURL(editor);

  await editFirstQuestion(page, "Half written");
  const length = await page.evaluate(() => window.history.length);

  for (const move of [back, back, forward]) {
    await stay(page, () => move(page));
    await expect(page).toHaveURL(editor);
    await expect(prompt(page)).toHaveValue("Half written");
  }
  expect(await page.evaluate(() => window.history.length)).toBe(length);
  // The page still works: the form takes more typing and a link still asks.
  await prompt(page).fill("Half written, more");
  await stay(page, () => page.getByRole("link", { name: "Quizzz" }).click());

  await leave(page, () => back(page));
  await expect(page).toHaveURL(`/courses/${courseId}`);
  await expect(page.getByRole("link", { name: "Edit", exact: true })).toBeVisible();

  // Nothing is unsaved now: the next Back and Forward just happen.
  const seen = dialogs(page);
  await back(page);
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Your courses" })).toBeVisible();
  await forward(page);
  await expect(page).toHaveURL(`/courses/${courseId}`);
  await forward(page);
  await expect(page).toHaveURL(editor);
  await expect(page.getByRole("button", { name: "Practice this set" })).toBeVisible();
  expect(seen).toEqual([]);
});

test("leaving by Forward goes forward", async ({ page }) => {
  const { editor } = await openEditor(page);
  await page.getByRole("link", { name: "Worked solutions" }).first().click();
  await expect(page).toHaveURL(/\/solutions$/);
  await back(page);
  await expect(page).toHaveURL(editor);
  await editFirstQuestion(page, "Half written");

  await leave(page, () => forward(page));
  await expect(page).toHaveURL(/\/solutions$/);
  await expect(page.getByRole("button", { name: "Add a solution" })).toBeVisible();
});

test("opening another question asks before dropping the one being edited", async ({ page }) => {
  await openEditor(page);
  await editFirstQuestion(page, "Half written");
  const other = page
    .getByRole("article", { name: "Question 2" })
    .getByRole("button", { name: "Edit", exact: true });

  await stay(page, () => other.click());
  await expect(prompt(page)).toHaveValue("Half written");
  // Focus goes back to the button that asked.
  await expect(other).toBeFocused();
  await stay(page, () => page.getByRole("button", { name: "Add question" }).click());
  await expect(prompt(page)).toHaveValue("Half written");

  await leave(page, () => other.click());
  await expect(prompt(page)).toHaveValue("Which function returns the length of a list?");
  // Nothing has changed in this one, so moving on does not ask.
  const seen = dialogs(page);
  await page.getByRole("button", { name: "Add question" }).click();
  await expect(page.getByRole("heading", { name: "New question" })).toBeVisible();
  expect(seen).toEqual([]);
});

test("worked solutions: editing another asks, deleting another keeps the draft", async ({
  page,
}) => {
  await signUp(page);
  const { ids } = await seedSet(page);
  const step = { instruction: "Count", code: "n = 1" };
  for (const methodLabel of ["loop", "recursion"]) {
    await post(page, `/api/questions/${ids[0]}/solutions`, { methodLabel, steps: [step, step] });
  }
  await page.goto(`/questions/${ids[0]}/solutions`);
  const section = (name: string) => page.getByRole("region", { name });
  const method = page.getByLabel(/^Method/);
  await section("loop").getByRole("button", { name: "Edit" }).click();
  await method.fill("loop, half written");

  await stay(page, () => section("recursion").getByRole("button", { name: "Edit" }).click());
  await expect(method).toHaveValue("loop, half written");

  const seen = dialogs(page);
  await section("recursion").getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await expect(section("recursion")).toBeHidden();
  await expect(method).toHaveValue("loop, half written");
  expect(seen).toEqual([]);
  page.removeAllListeners("dialog");

  await leave(page, () => section("loop").getByRole("button", { name: "Edit" }).click());
  await expect(method).toHaveValue("loop");
});

test("Practice this set and Sign out ask first, by keyboard too", async ({ page }) => {
  const { editor } = await openEditor(page);
  await editFirstQuestion(page, "Half written");

  for (const name of ["Practice this set", "Sign out"]) {
    const button = page.getByRole("button", { name });
    await button.focus();
    await stay(page, () => page.keyboard.press("Enter"));
    await expect(button).toBeFocused();
    await expect(page).toHaveURL(editor);
    await expect(prompt(page)).toHaveValue("Half written");
  }

  await leave(page, () => page.getByRole("button", { name: "Practice this set" }).click());
  await expect(page).toHaveURL(/\/play\//);

  await page.goto(editor);
  await editFirstQuestion(page, "Half written again");
  await leave(page, () => page.getByRole("button", { name: "Sign out" }).click());
  await expect(page).toHaveURL(/\/sign-in/);
});

test("no question is asked when nothing changed, or once it is saved", async ({ page }) => {
  const { courseId } = await openEditor(page);
  const seen = dialogs(page);
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await back(page);
  await expect(page).toHaveURL(`/courses/${courseId}`);
  await forward(page);

  await editFirstQuestion(page, choiceQuestion.prompt + " Really?");
  await page.getByRole("button", { name: "Save as new revision" }).click();
  await expect(page.getByRole("form", { name: "Question form" })).toBeHidden();
  await back(page);
  await expect(page).toHaveURL(`/courses/${courseId}`);
  expect(seen).toEqual([]);
});

test("edits on the import review screen are not lost silently", async ({ page }) => {
  await signUp(page);
  const courseId = await createCourse(page);
  await page.goto(`/courses/${courseId}`);
  await page.getByRole("link", { name: "Import from a document" }).click();
  await page.locator("input[type=file]").setInputFiles({
    name: "quiz.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Week 1\n\n1. What is len([1, 2])?\n\n- 1\n- **2**\n- 3\n"),
  });
  await page.getByRole("button", { name: /upload|import/i }).click();
  await expect(page.getByRole("heading", { name: "Review import" })).toBeVisible();
  const review = page.url();
  const card = page.getByRole("article", { name: "Question 1" });
  const edit = () => card.getByRole("button", { name: "Edit" }).click();

  // Open and unchanged: nothing to lose.
  await edit();
  const seen = dialogs(page);
  await back(page);
  await expect(page).toHaveURL(/\/import$/);
  await forward(page);
  await expect(page).toHaveURL(review);
  expect(seen).toEqual([]);
  page.removeAllListeners("dialog");

  await card.getByRole("button", { name: "Edit" }).or(prompt(page)).first().waitFor();
  if (!(await prompt(page).isVisible())) await edit();
  await prompt(page).fill("What does len give here?");
  await stay(page, () => back(page));
  await stay(page, () => page.getByRole("button", { name: "Sign out" }).click());
  await stay(page, () => page.getByRole("link", { name: "Quizzz" }).click());
  await expect(page).toHaveURL(review);
  await expect(prompt(page)).toHaveValue("What does len give here?");

  await leave(page, () => back(page));
  await expect(page).toHaveURL(/\/import$/);
});

test("a browser without the Navigation API keeps Back and Forward as they were", async ({
  page,
}) => {
  // Safari before 26.2 and Firefox before 147.
  await page.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined }));
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  const { courseId, editor } = await openEditor(page);
  expect(await page.evaluate(() => window.navigation)).toBeUndefined();
  await editFirstQuestion(page, "Half written");

  // A link still asks.
  await stay(page, () => page.getByRole("link", { name: "Quizzz" }).click());
  await expect(page).toHaveURL(editor);

  // Back and Forward cannot be asked about, and move as they always did.
  const seen = dialogs(page);
  await back(page);
  await expect(page).toHaveURL(`/courses/${courseId}`);
  await expect(page.getByRole("link", { name: "Edit", exact: true })).toBeVisible();
  await forward(page);
  await expect(page).toHaveURL(editor);
  await expect(page.getByRole("button", { name: "Practice this set" })).toBeVisible();
  expect(seen).toEqual([]);
  expect(errors).toEqual([]);
});

test("a feedback message is not lost silently", async ({ page }) => {
  await signUp(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Feedback" }).click();
  const message = page.getByRole("textbox", { name: "Your message" });
  await message.fill("Half a thought");

  await stay(page, () => back(page));
  await stay(page, () => page.getByRole("button", { name: "Sign out" }).click());
  await stay(page, () => page.getByRole("link", { name: "Quizzz" }).click());
  await expect(page).toHaveURL(/\/feedback/);
  await expect(message).toHaveValue("Half a thought");

  await leave(page, () => back(page));
  await expect(page).toHaveURL("/");
});
