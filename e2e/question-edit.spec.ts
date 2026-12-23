import { expect, test } from "@playwright/test";
import { createCourse, createSet, signUp } from "./helpers";

test("a write-code question keeps its edits when it is opened again", async ({ page }) => {
  await signUp(page);
  const courseId = await createCourse(page);
  const { setId } = await createSet(page, courseId, [
    {
      type: "write_code",
      prompt: "Write double(x).",
      language: "javascript",
      starterCode: "function double(x) {}",
      solution: "function double(x) {\n  return x + x;\n}",
      tests: [
        {
          id: "t1",
          name: "doubles",
          kind: "call",
          functionName: "double",
          args: [2],
          expected: 4,
        },
      ],
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "e2e" },
    },
  ]);
  await page.goto(`/question-sets/${setId}/edit`);

  const open = async () => {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByLabel("Reference solution")).toBeVisible();
  };
  await open();
  await page.getByLabel("Reference solution").fill("function double(x) {\n  return x * 2;\n}");
  await page.getByLabel("Starter code (optional)").fill("function double(x) {\n  // your code\n}");
  await page.getByLabel("Expected return value (JSON)").fill("4");
  await page.getByLabel("Test 1 name").fill("doubles two");
  await page.getByRole("button", { name: "Save as new revision" }).click();
  // Saving runs the reference solution against the tests first, then closes the form.
  await expect(page.getByRole("form", { name: "Question form" })).toBeHidden({ timeout: 45_000 });

  await page.reload();
  await open();
  await expect(page.getByLabel("Reference solution")).toHaveValue(
    "function double(x) {\n  return x * 2;\n}",
  );
  await expect(page.getByLabel("Starter code (optional)")).toHaveValue(
    "function double(x) {\n  // your code\n}",
  );
  await expect(page.getByLabel("Test 1 name")).toHaveValue("doubles two");
});
