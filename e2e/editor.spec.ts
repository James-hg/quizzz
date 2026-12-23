import { expect, test, type Page } from "@playwright/test";
import { createCourse, createSet, expectNoSeriousViolations, signUp } from "./helpers";

async function openExercise(page: Page) {
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [
    {
      type: "write_code",
      prompt: "Write add(a, b).",
      language: "python",
      solution: "def add(a, b):\n    return a + b\n",
      starterCode: "",
      tests: [
        { id: "t1", name: "adds", kind: "call", functionName: "add", args: [1, 2], expected: 3 },
      ],
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "e2e" },
    },
  ]);
  await page.goto(`/question-sets/${setId}/edit`);
  await page.getByRole("button", { name: "Practice this set" }).click();
  return page.getByLabel("Your Python code");
}

const undo = process.platform === "darwin" ? "Meta+z" : "Control+z";

test("the code box indents, undoes, runs from the keyboard and keeps code over a reload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const code = await openExercise(page);
  await code.click();
  await page.keyboard.type("def add(a, b):\nreturn a + b");
  await expect(code).toHaveValue("def add(a, b):\n    return a + b");
  await expect(page.locator(".code-editor-layer .hljs-keyword").first()).toBeVisible();

  // Tab is one step of the browser's own undo.
  await page.keyboard.press("Home");
  await page.keyboard.press("Tab");
  await expect(code).toHaveValue("def add(a, b):\n        return a + b");
  await page.keyboard.press(undo);
  await expect(code).toHaveValue("def add(a, b):\n    return a + b");

  await page.reload();
  await expect(code).toHaveValue("def add(a, b):\n    return a + b");
  await code.click();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("1 of 1 tests passed")).toBeVisible({ timeout: 45_000 });

  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(code).not.toBeFocused();
  await expectNoSeriousViolations(page, "code editor");
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByText(/practice and is not scored/)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test("the coloured text lies exactly under the typed text, and long lines scroll inside", async ({
  page,
}) => {
  const code = await openExercise(page);
  await code.fill(`${"x = 1\n".repeat(60)}y = "${"long ".repeat(60)}"`);
  await expect(page.locator(".code-editor-live")).toBeVisible();
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const layout = await page.evaluate(() => {
      const box = document.querySelector<HTMLTextAreaElement>(".code-editor textarea")!;
      const layer = document.querySelector<HTMLElement>(".code-editor-layer")!;
      const style = (el: Element) => {
        const s = getComputedStyle(el);
        return [s.fontFamily, s.fontSize, s.lineHeight, s.padding, s.letterSpacing, s.tabSize];
      };
      const [a, b] = [box.getBoundingClientRect(), layer.getBoundingClientRect()];
      return {
        sameText: JSON.stringify(style(box)) === JSON.stringify(style(layer)),
        offset: [a.left - b.left, a.top - b.top],
        // Nothing may scroll inside the text box itself, or the two would drift apart.
        inner: [box.scrollWidth - box.clientWidth, box.scrollHeight - box.clientHeight],
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect(layout).toEqual({ sameText: true, offset: [0, 0], inner: [0, 0], page: 0 });
  }

  // Typing at the end of the long line brings it into view, with the line numbers still there.
  await code.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  await page.keyboard.type("!");
  const view = await page.evaluate(() => {
    const scroller = document.querySelector(".code-editor")!;
    const numbers = document.querySelector(".code-editor-numbers")!;
    return {
      scrolled: scroller.scrollLeft > 0,
      numbers: Math.round(
        numbers.getBoundingClientRect().left - scroller.getBoundingClientRect().left,
      ),
    };
  });
  expect(view).toEqual({ scrolled: true, numbers: 1 });
});

test("a crash in the page is reported to this server", async ({ page }) => {
  await signUp(page);
  await page.goto("/try");
  const reported = page.waitForResponse((r) => r.url().endsWith("/api/errors"));
  await page.evaluate(() => {
    setTimeout(() => {
      throw new TypeError("e2e crash");
    });
  });
  const response = await reported;
  expect(response.status()).toBe(204);
  expect(response.request().postDataJSON()).toMatchObject({
    name: "TypeError",
    message: "e2e crash",
    path: "/try",
  });
});

test("leaving the question editor with unsaved text asks first", async ({ page }) => {
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, []);
  await page.goto(`/question-sets/${setId}/edit`);
  const asked: string[] = [];
  let agree = false;
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void (agree ? dialog.accept() : dialog.dismiss());
  });
  const prompt = page.getByLabel("Question", { exact: true });
  const elsewhere = page.getByRole("link", { name: "Try code" });
  await page.getByRole("button", { name: "Add question" }).click();
  await prompt.fill("Half a question");

  await elsewhere.click();
  expect(asked).toEqual(["confirm"]);
  await page.evaluate(() => setTimeout(() => location.reload()));
  await expect.poll(() => asked).toEqual(["confirm", "beforeunload"]);
  await expect(prompt).toHaveValue("Half a question");

  agree = true;
  await elsewhere.click();
  await expect(page).toHaveURL("/try");

  // Cancelled, so there is nothing left to lose.
  await page.goto(`/question-sets/${setId}/edit`);
  await page.getByRole("button", { name: "Add question" }).click();
  await prompt.fill("Never mind");
  await page.getByRole("button", { name: "Cancel" }).click();
  asked.length = 0;
  await elsewhere.click();
  await expect(page).toHaveURL("/try");
  expect(asked).toEqual([]);
});
