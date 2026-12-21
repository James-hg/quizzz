import { expect, test, type Page } from "@playwright/test";
import { createCourse, createSet, signUp, tabTo } from "./helpers";

/** Runs a program on the "Try code" page and returns once it has finished. */
async function runProgram(page: Page, language: "python" | "javascript", code: string) {
  await page.getByLabel("Language").selectOption(language);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const status = page.getByRole("status").filter({ hasText: "Finished" });
  await expect(status).toBeVisible({ timeout: 45_000 });
  return status;
}

test("Python and JavaScript run in the browser: output, errors and the time limit", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await signUp(page);
  await page.goto("/try");
  const output = page.getByLabel("Program output");

  await runProgram(page, "python", "print(6 * 7)");
  await expect(output).toContainText("42");
  await runProgram(page, "python", "raise ValueError('boom')");
  await expect(page.getByLabel("Errors")).toContainText("boom");
  await expect(await runProgram(page, "python", "while True:\n    pass")).toContainText(
    "time limit",
  );

  await runProgram(page, "javascript", "console.log(6 * 7)");
  await expect(output).toContainText("42");
  await runProgram(page, "javascript", "throw new Error('boom')");
  await expect(page.getByLabel("Errors")).toContainText("boom");
  await expect(await runProgram(page, "javascript", "while (true) {}")).toContainText("time limit");
});

async function practise(page: Page, questions: unknown[]) {
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, questions);
  await page.goto(`/question-sets/${setId}/edit`);
  await page.getByRole("button", { name: "Practice this set" }).click();
  await expect(page.getByRole("button", { name: "Submit answer" })).toBeVisible();
}

const next = async (page: Page) => page.getByRole("button", { name: "Next", exact: true }).click();

test("a Parsons problem can be solved with only the keyboard", async ({ page }) => {
  await practise(page, [
    {
      type: "parsons",
      prompt: "Add up the numbers.",
      lines: [
        { id: "q7", text: "total = 0", indent: 0 },
        { id: "c2", text: "for n in [1, 2]:", indent: 0 },
        { id: "m5", text: "total += n", indent: 1 },
      ],
      indentMatters: true,
    },
  ]);
  for (const line of ["total = 0", "for n in [1, 2]:", "total += n"]) {
    await tabTo(page, `Add "${line}" to the end of your solution`);
    await page.keyboard.press("Enter");
  }
  await tabTo(page, `Indent "total += n"`);
  await page.keyboard.press("Enter");
  await tabTo(page, "Submit answer");
  await page.keyboard.press("Enter");
  await expect(page.getByText("✓ Correct")).toBeVisible();
});

test("find and fix the bug: right, wrong line, and a fix nobody listed", async ({ page }) => {
  const bug = (prompt: string) => ({
    type: "bug_fix",
    prompt,
    codeSnippet: "def double(x):\n    return x + x + x",
    bugLines: [2],
    fixes: ["def double(x):\n    return x + x"],
  });
  await practise(page, [bug("First."), bug("Second."), bug("Third.")]);

  const attempt = async (line: number, fix: string) => {
    await page.getByRole("button", { name: new RegExp(`^Line ${line}:`) }).click();
    await page.getByLabel("Your fixed code").fill(fix);
    await page.getByRole("button", { name: "Submit answer" }).click();
  };
  await attempt(2, "def double(x):\n    return x + x");
  await expect(page.getByText("✓ Correct")).toBeVisible();
  await next(page);
  await attempt(1, "def double(x):\n    return x + x");
  await expect(page.getByText("✗ Not quite")).toBeVisible();
  await next(page);
  await attempt(2, "def double(x):\n    return 2 * x");
  await expect(page.getByText("can’t be checked automatically")).toBeVisible();
});

test("written code is run here and recorded as self-checked", async ({ page }) => {
  test.setTimeout(90_000);
  await practise(page, [
    {
      type: "write_code",
      prompt: "Write add(a, b).",
      language: "python",
      solution: "def add(a, b):\n    return a + b\n",
      starterCode: "def add(a, b):\n    pass\n",
      tests: [
        { id: "t1", name: "adds", kind: "call", functionName: "add", args: [1, 2], expected: 3 },
      ],
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "e2e" },
    },
  ]);
  const code = page.getByLabel("Your Python code");
  await code.fill("def add(a, b):\n    return a - b\n");
  await page.getByRole("button", { name: "Run tests" }).click();
  await expect(page.getByText("0 of 1 tests passed")).toBeVisible({ timeout: 45_000 });
  await code.fill("def add(a, b):\n    return a + b\n");
  await page.getByRole("button", { name: "Run tests" }).click();
  await expect(page.getByText("1 of 1 tests passed")).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByText(/practice and is not scored/)).toBeVisible();
});
