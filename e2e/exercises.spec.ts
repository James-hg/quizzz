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

/** Classes that `pickle`, `dataclasses` and `typing` can only handle in a registered module. */
const CLASSES = `from __future__ import annotations

import pickle
import sys
import typing
from dataclasses import dataclass, fields
from typing import ClassVar


@dataclass
class Node:
    value: int
    next: Node | None = None
    count: ClassVar[int] = 0


def check():
    copy = pickle.loads(pickle.dumps(Node(1, Node(2))))
    hints = typing.get_type_hints(Node)
    return [copy.next.value, [f.name for f in fields(Node)], hints["next"] == typing.Optional[Node]]`;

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

test("JavaScript prints values as Node does, and keeps what comes later", async ({ page }) => {
  test.setTimeout(150_000);
  await signUp(page);
  await page.goto("/try");
  const js = (code: string) => runProgram(page, "javascript", code);

  const quick = await js(
    "console.log(NaN, -Infinity, [undefined], new Map([[1, 2]]), new Set([1]), new Error('boom'))",
  );
  expect(await printed(page)).toBe(
    "NaN -Infinity [ undefined ] Map(1) { 1 => 2 } Set(1) { 1 } Error: boom\n",
  );
  // Nothing was pending, so the run did not wait.
  expect(Number((await quick.textContent())!.match(/ran in (\d+) ms/)![1])).toBeLessThan(2000);
  await js("const a = { name: 'a' }\na.self = a\nconsole.log(a)");
  expect(await printed(page)).toBe("<ref *1> { name: 'a', self: [Circular *1] }\n");

  for (const [code, output] of [
    ["setTimeout(() => console.log('later'), 100)", "later\n"],
    ["async function f() { await null; console.log('soon'); }\nf()", "soon\n"],
    [
      "let n = 0\nconst id = setInterval(() => { console.log(++n); if (n === 3) clearInterval(id) }, 20)",
      "1\n2\n3\n",
    ],
    [
      "const wait = (ms) => new Promise((done) => setTimeout(done, ms))\n" +
        "wait(50).then(() => wait(50)).then(() => console.log('chained'))\nconsole.log('first')",
      "first\nchained\n",
    ],
    [
      "const t = setTimeout(() => console.log('never'), 60000)\nclearTimeout(t)",
      "(nothing printed)",
    ],
  ] as const) {
    await expect(await js(code), code).toContainText("ran in");
    expect(await printed(page), code).toBe(output);
    await expect(page.getByLabel("Errors")).toHaveCount(0);
  }

  for (const [code, error] of [
    ["setTimeout(() => { throw new Error('in a timer') }, 10)", "Error: in a timer"],
    ["Promise.reject(new Error('rejected'))", "Error: rejected"],
    ["async function f() { await null; missing() }\nf()", "ReferenceError"],
    ["queueMicrotask(() => { throw new Error('in a microtask') })", "Error: in a microtask"],
    ["setTimeout(() => fetch('/api/health'), 10)", "Network access is not available"],
  ] as const) {
    await expect(await js(`console.log('start')\n${code}`), code).toContainText("with an error");
    expect(await printed(page), code).toBe("start\n");
    await expect(page.getByLabel("Errors")).toContainText(error);
  }

  // A timer that never ends is stopped by the time limit, and what it printed is kept.
  await expect(
    await js("console.log('start')\nsetInterval(() => console.log('tick'), 1000)"),
  ).toContainText("stopped by the time limit");
  expect(await printed(page)).toMatch(/^start\n(tick\n){3,5}$/);
  await expect(page.getByLabel("Errors")).toContainText("Stopped after 5 s");

  // Catching the output limit does not keep a timer going.
  await expect(
    await js("setInterval(() => { try { console.log('x'.repeat(8000)) } catch {} }, 5)"),
  ).toContainText("output limit reached");
});

test("write-code tests in JavaScript wait for promises and compare values as before", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const code = [
    "setInterval(() => {}, 1000)",
    "function add(a, b) { return new Promise((done) => setTimeout(() => done(a + b), 20)) }",
    "function pair(a) { return [a, { twice: a * 2 }] }",
    "",
  ].join("\n");
  await practise(page, [
    {
      type: "write_code",
      prompt: "Write add(a, b) and pair(a).",
      language: "javascript",
      solution: code,
      starterCode: "// your code\n",
      tests: [
        { id: "t1", name: "adds", kind: "call", functionName: "add", args: [1, 2], expected: 3 },
        {
          id: "t2",
          name: "pairs",
          kind: "call",
          functionName: "pair",
          args: [2],
          expected: [2, { twice: 4 }],
        },
      ],
      referenceCheck: { passedTestIds: ["t1", "t2"], runnerVersion: "e2e" },
    },
  ]);
  await page.getByLabel("Your JavaScript code").fill(code);
  await page.getByRole("button", { name: "Run tests" }).click();
  // The interval never ends; the values are there, so the tests still pass.
  await expect(page.getByText("2 of 2 tests passed")).toBeVisible({ timeout: 45_000 });
});

test("a Python program runs as __main__, in a module of its own that lasts one run", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await signUp(page);
  await page.goto("/try");
  const python = (code: string) => runProgram(page, "python", code);
  const output = async (code: string) => {
    await python(code);
    return printed(page);
  };
  const guarded = (body: string) =>
    `def main():\n${body}\n\nif __name__ == "__main__":\n    main()`;

  expect(await output(guarded("    print('hello')"))).toBe("hello\n");
  expect(await output("class A:\n    pass\n\nprint(__name__)\nprint(A)")).toBe(
    "__main__\n<class '__main__.A'>\n",
  );

  // Libraries find the program's classes through sys.modules.
  expect(await output(`${CLASSES}\n\nprint(check())`)).toBe(`[2, ['value', 'next'], True]\n`);

  await python(guarded("    raise ValueError('boom')"));
  await expect(page.getByLabel("Errors")).toContainText('File "main.py", line 5, in <module>');
  await expect(page.getByLabel("Errors")).toContainText('File "main.py", line 2, in main');

  // What a program leaves on __main__ is gone in the next one, however it ended.
  const leave = "import __main__\nx = 1\nprint(__main__.x, hasattr(__main__, 'left'))";
  for (const end of ["", "exit()", "raise ValueError", "print('x' * 30000)"]) {
    const shown = await output(`${leave}\n__main__.left = True\n${end}`);
    expect(shown, end).toMatch(/^1 False\n/);
  }
  expect(await output("import sys\nprint(hasattr(sys.modules['__main__'], 'x'))")).toBe("False\n");

  // Finalisers still run within their own run, also for a value on the last line.
  const loud = "class Loud:\n    def __del__(self):\n        print('gone')\n\n";
  expect(await output(`${loud}kept = Loud()`)).toBe("gone\n");
  expect(await output(`${loud}Loud()`)).toBe("gone\n");
});

test("guarded code runs when a program is run, not when one function is tested", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const code = `${CLASSES}

def main():
    import __main__
    print("Hello", input())
    print(check(), hasattr(__main__, "seen"), "main" in sys.modules)
    __main__.seen = True


def loaded_as():
    return [__name__, "main" in sys.modules, ran]


def left_over():
    import __main__
    found = hasattr(__main__, "seen")
    __main__.seen = True
    return found


ran = False
if __name__ == "__main__":
    ran = True
    main()
`;
  const runs = (id: string) => ({
    id,
    name: id,
    kind: "io",
    stdin: "Ada",
    expected: "Hello Ada\n[2, ['value', 'next'], True] False False",
  });
  const call = (id: string, functionName: string, expected: unknown) => ({
    id,
    name: id,
    kind: "call",
    functionName,
    args: [],
    expected,
  });
  const tests = [
    runs("t1"),
    call("t2", "check", [2, ["value", "next"], true]),
    call("t3", "loaded_as", ["main", true, false]),
    call("t4", "left_over", false),
    call("t5", "left_over", false),
    runs("t6"),
  ];
  await practise(page, [
    {
      type: "write_code",
      prompt: "Greet, and check the list.",
      language: "python",
      solution: code,
      starterCode: "# your code\n",
      tests,
      referenceCheck: { passedTestIds: tests.map((t) => t.id), runnerVersion: "e2e" },
    },
  ]);
  await page.getByLabel("Your Python code").fill(code);
  await page.getByRole("button", { name: "Run tests" }).click();
  await expect(page.getByText("6 of 6 tests passed")).toBeVisible({ timeout: 45_000 });
});

test("a reference solution that uses the guard passes the check on save", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page);
  const { setId } = await createSet(page, await createCourse(page), [
    {
      type: "write_code",
      prompt: "Print hello.",
      language: "python",
      solution: "def main():\n    print('hello')\n\nif __name__ == '__main__':\n    main()\n",
      starterCode: "",
      tests: [{ id: "t1", name: "greets", kind: "io", stdin: "", expected: "hello" }],
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "e2e" },
    },
  ]);
  await page.goto(`/question-sets/${setId}/edit`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.getByRole("form", { name: "Question form" });
  await form.getByRole("button", { name: /save/i }).click();
  const failed = page.getByRole("list", { name: "Tests the reference solution failed" });
  await expect(form.or(failed).first()).toBeVisible();
  await expect(form).toBeHidden({ timeout: 45_000 });
});
