import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "quizzz-text-import-"));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as uploadPost } from "@/app/api/courses/[courseId]/imports/route";
import { GET as formatsGet } from "@/app/api/import/formats/route";
import { GET as segmentGet } from "@/app/api/sources/segments/[segmentId]/route";
import { createCourse } from "@/server/content/courses";
import { getDb } from "@/server/db";
import { importDrafts, sourceSegments } from "@/server/db/schema";
import { locationOf } from "@/server/retrieval/segments";
import { call } from "@/test/api";
import { authRequest } from "@/test/auth-helpers";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
});
beforeEach(async () => {
  courseId = (await createCourse(db, alice.id, { title: `C ${Math.random()}`, subject: "CS" })).id;
});
afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
  await rm(storageDir, { recursive: true, force: true });
});

async function upload(name: string, content: string | Uint8Array<ArrayBuffer>) {
  const form = new FormData();
  form.set("file", new File([content], name));
  const response = await uploadPost(
    new Request("http://localhost:3000/x", {
      method: "POST",
      headers: { cookie: alice.cookie, origin: "http://localhost:3000" },
      body: form,
    }),
    { params: Promise.resolve({ courseId }) },
  );
  return { status: response.status, body: await response.json() };
}

async function segmentsOf(importId: string) {
  const [draft] = await db.select().from(importDrafts).where(eq(importDrafts.id, importId));
  return db
    .select()
    .from(sourceSegments)
    .where(eq(sourceSegments.sourceDocumentId, draft!.sourceDocumentId))
    .orderBy(asc(sourceSegments.ordinal));
}

const QUIZ = [
  "# Lists", // 1
  "", // 2
  "A list keeps items **in order**.", // 3
  "", // 4
  "```python", // 5
  "xs = [3, 1, 2]", // 6
  "xs.sort()", // 7
  "```", // 8
  "", // 9
  "1. What does len([]) return?", // 10
  "   - 1", // 11
  "   - **0**", // 12
  "   - None", // 13
  "2. Which method adds to the end of a list?", // 14
  "   - **append**", // 15
  "   - insert", // 16
].join("\n");

describe("Markdown", () => {
  it("imports questions marked with bold answers, and the notes with line and heading citations", async () => {
    const { status, body } = await upload("week2.md", QUIZ);
    expect(status).toBe(201);
    const items = body.import.items.map(
      (i: {
        payload: { prompt: string; options: { text: string }[]; correctOptionIds: string[] };
      }) => ({
        prompt: i.payload.prompt,
        options: i.payload.options.map((o) => o.text),
        correct: i.payload.correctOptionIds,
      }),
    );
    expect(items).toEqual([
      { prompt: "What does len([]) return?", options: ["1", "0", "None"], correct: ["b"] },
      {
        prompt: "Which method adds to the end of a list?",
        options: ["append", "insert"],
        correct: ["a"],
      },
    ]);

    const segments = await segmentsOf(body.import.id);
    const code = segments.find((s) => s.kind === "code")!;
    expect(code.text).toBe("xs = [3, 1, 2]\nxs.sort()");
    expect(code.anchor).toEqual({ line: 5, endLine: 8, headingPath: ["Lists"] });
    expect(locationOf(code.anchor as never)).toBe('lines 5–8, under "Lists"');
  });

  it("stores HTML in Markdown as text and serves it only as JSON data", async () => {
    const hostile = 'Notes <script>alert(1)</script> and <img src=x onerror="alert(2)">';
    const { status, body } = await upload("evil.md", `# Notes\n\n${hostile}\n`);
    expect(status).toBe(201);
    const segment = (await segmentsOf(body.import.id)).find((s) => s.kind === "paragraph")!;
    expect(segment.text).toBe(hostile);
    const served = await call(segmentGet, "/api/x", alice, { params: { segmentId: segment.id } });
    expect(served.status).toBe(200);
    expect(served.body.segment.text).toBe(hostile);
    expect(
      (await call(segmentGet, "/api/x", bob, { params: { segmentId: segment.id } })).status,
    ).toBe(404);
  });
});

describe("plain text", () => {
  it("imports notes as material with line citations, and says why there are no questions", async () => {
    const { status, body } = await upload(
      "notes.txt",
      "Recursion\ncalls itself.\n\n- base case\n- step\n",
    );
    expect(status).toBe(201);
    expect(body.import.items).toEqual([]);
    const warning = body.import.warnings.find(
      (w: { code: string }) => w.code === "no_question_detector",
    );
    expect(warning.message).toMatch(/Markdown/);
    const segments = await segmentsOf(body.import.id);
    expect(segments.map((s) => [s.kind, s.text, s.anchor])).toEqual([
      ["paragraph", "Recursion calls itself.", { line: 1, endLine: 2 }],
      ["list_item", "base case", { line: 4 }],
      ["list_item", "step", { line: 5 }],
    ]);
  });
});

describe("files that are not UTF-8", () => {
  const QUIZ = "1. Which is a loop? (café 😀)\n   - **while**\n   - if\n";
  const utf16 = () => Buffer.from(`\ufeff${QUIZ}`, "utf16le");

  it.each([
    ["UTF-16 LE", () => utf16()],
    ["UTF-16 BE", () => utf16().swap16()],
  ])("reads %s with a byte order mark", async (_name, bytes) => {
    const { status, body } = await upload("quiz.md", new Uint8Array(bytes()));
    expect(status, JSON.stringify(body)).toBe(201);
    expect(body.import.items[0].payload).toMatchObject({
      prompt: "Which is a loop? (café 😀)",
      correctOptionIds: ["a"],
    });
  });

  it.each(["notes.txt", "lab.py"])("asks for %s to be saved as UTF-8", async (name) => {
    const { status, body } = await upload(
      name,
      new Uint8Array(Buffer.from("# caf\u00e9\n", "latin1")),
    );
    expect(status).toBe(415);
    expect(body.error).toMatchObject({ code: "not_utf8" });
    expect(body.error.message).toMatch(/Save it again with UTF-8/);
    expect(body.error.message).not.toMatch(/Supported formats/);
  });
});

describe("source files", () => {
  const marker = path.join(storageDir, `ran-${Math.random().toString(36).slice(2)}`);
  const FILES: Record<string, string> = {
    "lab.py": `import os\nos.system("touch ${marker}")\n\ndef area(r):\n    return 3.14 * r * r\n`,
    "Lab.java":
      "public class Lab {\n    static int twice(int x) {\n        return 2 * x;\n    }\n}\n",
    "lab.c": '#include <stdio.h>\n\nint main(void) {\n    printf("hi\\n");\n    return 0;\n}\n',
    "lab.h": "int twice(int x);\n",
    "lab.cpp": "#include <iostream>\n\nint main() {\n    std::cout << 1;\n}\n",
    "lab.js": `require("fs").writeFileSync(${JSON.stringify(marker)}, "x");\n\nfunction twice(x) {\n  return 2 * x;\n}\n`,
  };

  it.each(Object.keys(FILES))(
    "imports %s as code material with line ranges, without running it",
    async (name) => {
      const { status, body } = await upload(name, FILES[name]!);
      expect(status).toBe(201);
      expect(body.import.items).toEqual([]);
      expect(
        body.import.warnings.map((w: { code: string; message: string }) => w.message),
      ).toContainEqual(expect.stringMatching(/never run/));
      const segments = await segmentsOf(body.import.id);
      expect(segments.length).toBeGreaterThan(0);
      expect(segments.every((s) => s.kind === "code")).toBe(true);
      // Every line of code is in some piece; only the blank lines between pieces are not.
      const nonBlank = (text: string) => text.split("\n").filter((l) => l.trim() !== "");
      expect(nonBlank(segments.map((s) => s.text).join("\n"))).toEqual(nonBlank(FILES[name]!));
      expect((segments[0]!.anchor as { line: number }).line).toBe(1);
      expect(existsSync(marker)).toBe(false);
    },
  );

  it("splits a Python file into its functions", async () => {
    const { body } = await upload("lab.py", FILES["lab.py"]!);
    const segments = await segmentsOf(body.import.id);
    expect(segments.map((s) => [s.anchor, s.text.split("\n")[0]])).toEqual([
      [{ line: 1, endLine: 2 }, "import os"],
      [{ line: 4, endLine: 5 }, "def area(r):"],
    ]);
  });

  it("refuses binary bytes under a source-file name", async () => {
    const { status, body } = await upload(
      "lab.py",
      new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 0, 1, 2]),
    );
    expect(status).toBe(415);
    expect(body.error.code).toBe("unsupported_format");
  });
});

it("lists every importable format", async () => {
  const response = await formatsGet(authRequest("/x", { cookie: alice.cookie }));
  expect((await response.json()).formats.map((f: { extension: string }) => f.extension)).toEqual([
    "docx",
    "pdf",
    "pptx",
    "txt",
    "md",
    "py",
    "java",
    "c",
    "h",
    "cpp",
    "js",
  ]);
});
