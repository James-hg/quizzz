import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export const PASSWORD = "e2e horse battery";

/** A fresh account, signed in: `page.request` shares its cookies with the page. */
export async function signUp(page: Page, name = "E2E") {
  const email = `${randomUUID()}@example.test`;
  await post(page, "/api/auth/sign-up/email", { email, password: PASSWORD, name });
  return { email };
}

export async function post<T = Record<string, unknown>>(page: Page, url: string, data: unknown) {
  const origin = new URL(test_baseURL()).origin;
  const response = await page.request.post(url, { data, headers: { origin } });
  expect(response.ok(), `${url}: ${response.status()} ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

const test_baseURL = () => `http://localhost:${process.env.E2E_PORT ?? 3100}`;

/** A course with one set of the student's own questions, ready to practise. */
export async function seedSet(page: Page) {
  const { course } = await post<{ course: { id: string } }>(page, "/api/courses", {
    title: "Intro to programming",
    subject: "CS",
    language: "python",
  });
  const { questionSet } = await post<{ questionSet: { id: string } }>(
    page,
    `/api/courses/${course.id}/question-sets`,
    { title: "Lists and loops" },
  );
  const url = `/api/question-sets/${questionSet.id}/questions`;
  await post(page, url, {
    type: "mcq_single",
    prompt: "What does this print?",
    codeSnippet: "items = [1, 2, 3]\nfor item in items:\n    print(item * 10, end=' ')",
    options: [
      { id: "a", text: "10 20 30" },
      { id: "b", text: "1 2 3" },
    ],
    correctOptionIds: ["a"],
  });
  await post(page, url, {
    type: "short_answer",
    prompt: "Which function returns the length of a list?",
    accepted: ["len"],
    caseSensitive: false,
  });
  return { courseId: course.id, setId: questionSet.id };
}

/** Fails on any violation axe rates serious or critical, naming the elements. */
export async function expectNoSeriousViolations(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(bad, where).toEqual([]);
}

/** The page itself never scrolls sideways; wide things scroll inside their own box. */
export async function expectNoSidewaysScroll(page: Page, where: string) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `${where} is wider than the screen`).toBeLessThanOrEqual(0);
}

/** Buttons and form controls a finger has to hit. */
export async function expectTouchTargets(page: Page, where: string) {
  const small = await page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        "button, .btn, select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]), .option",
      ),
    ]
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 1 && (box.height < 43.5 || box.width < 43.5))
      .map(
        ({ el, box }) =>
          `${el.tagName} "${el.textContent?.trim().slice(0, 30)}" ${box.width}x${box.height}`,
      ),
  );
  expect(small, `${where} has small touch targets`).toEqual([]);
}

/** Moves focus with Tab until the named element has it. Fails if it cannot be reached. */
export async function tabTo(page: Page, name: RegExp | string, max = 60) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return "";
      const label = (el as HTMLInputElement).labels?.[0]?.textContent;
      return (el.getAttribute("aria-label") ?? label ?? el.textContent ?? "").trim();
    });
    if (typeof name === "string" ? focused === name : name.test(focused)) return;
  }
  throw new Error(`Could not reach ${String(name)} with the keyboard`);
}
