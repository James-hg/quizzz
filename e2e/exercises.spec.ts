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

/** What the output box holds, exactly: `toHaveText` would forgive missing and extra newlines. */
const printed = (page: Page, label = "Program output") => page.getByLabel(label).textContent();

test("Python output is shown exactly as printed, and only in its own run", async ({ page }) => {
  test.setTimeout(150_000);
  await signUp(page);
  await page.goto("/try");
  const python = (code: string) => runProgram(page, "python", code);
  const nothingLeftOver = async () => {
    await python("print('next')");
    expect(await printed(page)).toBe("next\n");
  };

  // No final newline: shown in this run, without one being added.
  await python("print('left', end='')");
  expect(await printed(page)).toBe("left");
  await nothingLeftOver();
  await python("import sys\nsys.stderr.write('careful')");
  expect(await printed(page, "Warnings")).toBe("careful");
  await nothingLeftOver();
  await expect(page.getByLabel("Warnings")).toHaveCount(0);

  // The order of printed text, and characters that take several bytes, survive.
  await python("print('a', end='')\nprint('b')\nprint('é' * 9000, end='')");
  expect(await printed(page)).toBe(`ab\n${"é".repeat(9000)}`);

  // A crash in the middle of a line keeps what came before it, on stdout and stderr.
  await python(
    "import sys\nprint('half', end='')\nsys.stderr.write('note')\nraise ValueError('boom')",
  );
  expect(await printed(page)).toBe("half");
  expect(await printed(page, "Errors")).toMatch(/^note\nTraceback [\s\S]*ValueError: boom\n$/);
  await nothingLeftOver();

  // The output limit still stops a program, whether it prints lines or one long one.
  for (const code of ["while True:\n    print('x', end='')", "print('y' * 30000, end='')"]) {
    await expect(await python(code)).toContainText("output limit reached");
    await expect(page.getByLabel("Program output")).toContainText("output cut off at the limit");
    const kept = (await printed(page))!.replace("\n… output cut off at the limit", "");
    expect(kept.length).toBeLessThanOrEqual(20_000);
    await nothingLeftOver();
  }

  await expect(await python("print('unfinished', end='')\nwhile True:\n    pass")).toContainText(
    "time limit",
  );
  await nothingLeftOver();

  // A program that swaps or closes the streams does not affect the next one.
  await python("import io, sys\nsys.stdout = io.StringIO()\nprint('hidden')");
  await nothingLeftOver();
  await python("import sys\nsys.stdout.close()");
  await nothingLeftOver();
});

test("input a Python program did not read is not given to the next run", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page);
  await page.goto("/try");
  const input = page.getByLabel("Input (one line per input() call)");

  await input.fill("first\nunread");
  await runProgram(page, "python", "print(input())");
  expect(await printed(page)).toBe("first\n");
  await input.fill("second");
  await runProgram(page, "python", "print(input())");
  expect(await printed(page)).toBe("second\n");
  await runProgram(page, "python", "name = input('Name? ')\nprint(name)");
  expect(await printed(page)).toBe("Name? second\n");
});

test("a write-code exercise that prints without a newline passes every test", async ({ page }) => {
  test.setTimeout(90_000);
  const code = "for i in range(3):\n    print('*', end='')\n";
  const stars = (id: string) => ({ id, name: id, kind: "io", stdin: "", expected: "***" });
  await practise(page, [
    {
      type: "write_code",
      prompt: "Print three stars on one line.",
      language: "python",
      solution: code,
      starterCode: "# print the stars\n",
      tests: [stars("t1"), stars("t2")],
      referenceCheck: { passedTestIds: ["t1", "t2"], runnerVersion: "e2e" },
    },
  ]);
  await page.getByLabel("Your Python code").fill(code);
  await page.getByRole("button", { name: "Run tests" }).click();
  await expect(page.getByText("2 of 2 tests passed")).toBeVisible({ timeout: 45_000 });
});

test("exit(), quit() and sys.exit() end a Python program without a traceback", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page);
  await page.goto("/try");
  const python = (code: string) => runProgram(page, "python", code);

  for (const exit of [
    "exit()",
    "quit()",
    "import sys\nsys.exit()",
    "import sys\nsys.exit(0)",
    "raise SystemExit",
  ]) {
    await expect(await python(`print(1)\n${exit}\nprint(2)`)).toContainText("ran in");
    expect(await printed(page), exit).toBe("1\n");
    await expect(page.getByLabel("Errors")).toHaveCount(0);
    await expect(page.getByLabel("Warnings")).toHaveCount(0);
  }
  // quit() closes sys.stdin; the next run can still read.
  await python("print(input())");
  expect(await printed(page)).toBe("Ada\n");

  const failed = await python("print('a', end='')\nimport sys\nsys.exit(3)");
  await expect(failed).toContainText("stopped with an error");
  expect(await printed(page)).toBe("a");
  expect(await printed(page, "Errors")).toBe("The program ended with exit code 3.\n");

  await python("import sys\nsys.stderr.write('note')\nsys.exit('No file given')");
  expect(await printed(page, "Errors")).toBe("note\nNo file given\n");

  // An earlier exit is not reported for a later error.
  await python("raise ValueError('boom')");
  await expect(page.getByLabel("Errors")).toContainText("ValueError: boom");
});

test("a write-code exercise can end with exit(), but a function has to return", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const code = "def double(x):\n    exit()\n\nprint('done')\nexit()\n";
  await practise(page, [
    {
      type: "write_code",
      prompt: "Print done, then stop. Also write double(x).",
      language: "python",
      solution: "def double(x):\n    return 2 * x\n\nprint('done')\n",
      starterCode: "# your code\n",
      tests: [
        { id: "t1", name: "prints", kind: "io", stdin: "", expected: "done" },
        { id: "t2", name: "doubles", kind: "call", functionName: "double", args: [2], expected: 4 },
      ],
      referenceCheck: { passedTestIds: ["t1", "t2"], runnerVersion: "e2e" },
    },
  ]);
  await page.getByLabel("Your Python code").fill(code);
  await page.getByRole("button", { name: "Run tests" }).click();
  await expect(page.getByText("1 of 2 tests passed")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByLabel("Error", { exact: true })).toContainText(
    "The program ended before double() returned",
  );
});
