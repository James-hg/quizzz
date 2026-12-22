import { describe, expect, it } from "vitest";
import { describeBrowser, describeError, describeRoute } from "./describe";

const error = (message: string, stack?: string) =>
  Object.assign(new Error(message), stack === undefined ? {} : { stack });

describe("describeError", () => {
  it("keeps what helps to find a bug", () => {
    const result = describeError(
      new TypeError("Cannot read properties of undefined (reading 'title')"),
    );
    expect(result.name).toBe("TypeError");
    expect(result.message).toBe("Cannot read properties of undefined (reading 'title')");
    expect(result.stack).toContain("describe.test.ts");
  });

  it("drops typed text, addresses, ids and tokens", () => {
    const secret = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";
    const { message } = describeError(
      error(
        `Unexpected token, "my secret answer" is not valid JSON for ada@example.com in 3f0c1a52-9a55-4a1e-8b7b-2f7f3f2f9a10 with ${secret} at https://x.test/a?email=ada%40example.com`,
      ),
    );
    for (const gone of ["secret answer", "ada", "3f0c1a52", secret]) {
      expect(message).not.toContain(gone);
    }
  });

  it("keeps a failed query's code and SQL, never its values", () => {
    const failed = Object.assign(
      new Error('Failed query: insert into "user" values ($1)\nparams: ada@example.com,hunter2'),
      {
        query: "insert into user values ($1)",
        params: ["ada@example.com", "hunter2"],
        cause: Object.assign(new Error('duplicate key "user_email"'), {
          code: "23505",
          severity: "ERROR",
          constraint_name: "user_email_unique",
        }),
      },
    );
    const result = describeError(failed);
    expect(result.message).toBe(
      "Database error 23505 user_email_unique in: insert into user values ($1)",
    );
    expect(JSON.stringify(result)).not.toMatch(/hunter2|ada@/);
  });

  it("keeps only code locations from the stack, for Chrome and for Firefox and Safari", () => {
    expect(
      describeError(error("x", "Error: my private text\n    at f (https://q.test/a.js?v=1:2:3)"))
        .stack,
    ).toBe("at f (https://q.test/a.js:2:3)");
    expect(describeError(error("x", "f@https://q.test/a.js:2:3\nprivate")).stack).toBe(
      "f@https://q.test/a.js:2:3",
    );
  });

  it("copes with anything thrown, and with terminal control codes", () => {
    expect(describeError(undefined).message).toBe("(no message)");
    expect(describeError("plain").message).toBe("plain");
    expect(describeError(error("a\u001b[31mb\nc")).message).toBe("a [31mb c");
    expect(describeError(error("x".repeat(5000))).message.length).toBeLessThanOrEqual(300);
  });
});

describe("describeRoute", () => {
  it("replaces ids, invitation codes and anything after the path", () => {
    expect(describeRoute("/question-sets/3f0c1a52-9a55-4a1e-8b7b-2f7f3f2f9a10/edit?q=1#x")).toBe(
      "/question-sets/[id]/edit",
    );
    expect(describeRoute("/join/abcdefghjk")).toBe("/join/[code]");
    expect(describeRoute("GET /api/items/42")).toBe("GET /api/items/[id]");
  });
});

describe("describeBrowser", () => {
  it.each([
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1",
      "Safari 19 on iOS",
    ],
    [
      "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36",
      "Chrome 159 on Android",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0",
      "Edge 159 on Windows",
    ],
    ["curl/8", "Another browser on an unknown system"],
  ])("%s", (agent, expected) => {
    expect(describeBrowser(agent)).toBe(expected);
  });
});
