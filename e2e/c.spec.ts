import { expect, test, type Page } from "@playwright/test";
import { createCourse, createSet, signUp } from "./helpers";

const main = (body: string, includes = "#include <stdio.h>\n") =>
  `${includes}\nint main(void) {\n${body}\n}\n`;

/** Runs a C program on the "Try code" page and returns once it has finished. */
async function runC(page: Page, code: string, stdin = "") {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Input", { exact: true }).fill(stdin);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const status = page.getByRole("status").filter({ hasText: "Finished" });
  await expect(status).toBeVisible({ timeout: 90_000 });
  return status;
}

test("C is compiled and run in the browser, and mistakes are explained", async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page);
  await page.goto("/try");
  await page.getByLabel("Language").selectOption("c");
  const output = page.getByLabel("Program output");
  const errors = page.getByLabel("Errors");

  await runC(
    page,
    main('int a, b;\nwhile (scanf("%d %d", &a, &b) == 2) printf("%d\\n", a + b);'),
    "2 3\n40 2\n",
  );
  await expect(output).toContainText("5\n42");

  await runC(page, main('printf("oops")'));
  await expect(errors).toContainText(/main\.c:\d+:\d+: error: expected/);

  await runC(page, main('int unused;\nputs("fine");\nreturn 0;'));
  await expect(page.getByLabel("Warnings")).toContainText("unused variable");

  // Each of these carries on silently in plain WebAssembly; the run has to stop instead.
  const stopped = "something C does not allow";
  await runC(page, main('int zero = 0;\nprintf("before\\n");\nprintf("%d\\n", 1 / zero);'));
  await expect(output).toContainText("before");
  await expect(errors).toContainText(stopped);
  await runC(page, main('int *p = 0;\n*p = 5;\nprintf("%d\\n", *p);'));
  await expect(errors).toContainText(stopped);
  await runC(page, main('int v[3] = {1, 2, 3};\nint i = 3;\nprintf("%d\\n", v[i]);'));
  await expect(errors).toContainText(stopped);

  await runC(page, main("int a[4] = {0};\nassert(a[0] == 1);", "#include <assert.h>\n"));
  await expect(errors).toContainText("Assertion failed");
  await expect(errors).not.toContainText(stopped);

  await runC(
    page,
    "int f(int n) { int a[64]; a[n % 64] = n; return f(n + 1) + a[0]; }\nint main(void) { return f(0); }\n",
  );
  await expect(errors).toContainText(/too deeply|memory it does not own/);

  await runC(page, main("return 3;"));
  await expect(errors).toContainText("exit code 3");

  await expect(await runC(page, main("for (;;) {}"))).toContainText("time limit");
  await expect(await runC(page, main('for (;;) puts("again");'))).toContainText("output limit");

  // Memory from malloc, and the compiler is still there after all of the above.
  await runC(
    page,
    main(
      'int *a = malloc(1000 * sizeof *a);\na[999] = 7;\nprintf("%d\\n", a[999]);\nfree(a);',
      "#include <stdio.h>\n#include <stdlib.h>\n",
    ),
  );
  await expect(output).toContainText("7");

  // The rest of the standard library a first course uses.
  await runC(
    page,
    main(
      'char word[16];\nstrcpy(word, "root");\nprintf("%s %.3f %zu\\n", word, sqrt(2.0), strlen(word));',
      "#include <math.h>\n#include <stdio.h>\n#include <string.h>\n",
    ),
  );
  await expect(output).toContainText("root 1.414 4");
});

test("a C exercise is checked when written, run by the student and self-checked", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, []);
  await page.goto(`/question-sets/${setId}/edit`);

  // Writing it: the reference solution is compiled and run before it can be saved.
  await page.getByRole("button", { name: "Add question" }).click();
  const form = page.getByRole("form", { name: "Question form" });
  await form.getByLabel("Question type").selectOption("write_code");
  await form.getByLabel("Question", { exact: true }).fill("Print twice the number you read.");
  await form.getByLabel("Language").selectOption("c");
  const solution = (factor: number) =>
    main(`int n;\nscanf("%d", &n);\nprintf("%d\\n", n * ${factor});`);
  await form.getByLabel("Reference solution", { exact: true }).fill(solution(3));
  await form.getByLabel("Test 1 name").fill("doubles 21");
  await form.getByLabel("Input", { exact: true }).fill("21");
  await form.getByLabel("Expected output").fill("42");
  await form.getByRole("button", { name: "Add question" }).click();
  await expect(form.getByLabel("Tests the reference solution failed")).toContainText("got 63", {
    timeout: 90_000,
  });
  await form.getByLabel("Reference solution", { exact: true }).fill(solution(2));
  await form.getByRole("button", { name: "Add question" }).click();
  await expect(form).toBeHidden({ timeout: 90_000 });

  await page.getByRole("button", { name: "Practice this set" }).click();
  const code = page.getByLabel("Your C code");
  await code.fill(solution(1));
  await page.getByRole("button", { name: "Run tests" }).click();
  await expect(page.getByText("0 of 1 tests passed")).toBeVisible({ timeout: 90_000 });
  await code.fill(solution(2));
  await page.getByRole("button", { name: "Run tests" }).click();
  await expect(page.getByText("1 of 1 tests passed")).toBeVisible({ timeout: 90_000 });
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByText(/practice and is not scored/)).toBeVisible();
});
