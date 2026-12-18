# Quizzz: implementation plan to finish the app (CS-focused)

> Approved by the owner on 2026-12-17. **The implementing agent works through it top to bottom.** Every work package (WP) is one branch and one PR into `dev`. When this plan and an older ticket disagree, this plan wins; when this plan and `AGENTS.md` disagree, ask the owner.

## 1. Context

Quizzz started as a DOCX→Quizizz converter. It's now a Next.js study app built from `PROJECT_BRIEF.md`.

The owner is a **peer tutor for first-year CS courses** and is refocusing the app on **CS only: helping first-year students practise code**.

Status on `dev` @ `16c9bba`:
- **Phase A** (#1–#26) and **Phase B** (#19–#28, #100, #101) are merged.
- **Open:** #102 (B13, editor approve bypass) and #103 (B14, eval cases; blocked on the owner's content).
- **Phases C–E** (24 tickets) haven't started.

This plan replaces the remaining roadmap with a CS-focused one and specifies every remaining piece of work, so one agent can finish the app.

### Owner decisions (2026-12-17). Do not reopen them.

| Topic | Decision |
|---|---|
| Users | Students practise alone (as today) **and** tutors can share practice sets. Sharing only distributes; the tutor sees **no** student data. |
| Languages | All 5 stay: Python, Java, C, C++, JavaScript. |
| Running code | In the browser only. **Python and JavaScript first.** Java/C/C++ get research plus a per-language go/no-go by the owner (WP-D6). |
| Exercise types | Write code checked by tests; trace / predict output; find and fix the bug; Parsons (reorder lines). The existing MCQ, short answer and fill-in-the-blank stay. |
| Trust | Browser-run results are **practice evidence only**, labelled "self-checked". Exam mode and scored evidence use server-graded types only. |
| AI tutor | **Hints only, never full code.** The AI never writes a full solution to an exercise. A full solution comes only from an owner-written answer, and only after the student has attempted the exercise. |
| Imports | DOCX (built), text PDF, PPTX, TXT/Markdown, **source code files**. Drop CSV/XLSX (#33). No Jupyter, no OCR (#52 closed). |

## 2. How to work (rules for the implementing agent)

1. **Read before you code:**
   - `AGENTS.md`, `PROJECT_BRIEF.md` (after WP0 updates it), and this file.
   - The `docs/` reference docs: `api.md`, `ai-model.md`, `learning-schema.md`, `planner.md`, `review-scheduler.md`.
   - Next.js 16 is new: read `node_modules/next/dist/docs/` for any Next API you touch (AGENTS.md says so).
2. **Branching:**
   - Use your dev-slot worktree (`../quizzz-dev1` or `../quizzz-dev2`, with its own databases and port; see the memory note `dev-slot-worktrees`).
   - `git fetch && git switch -c <wp-branch> origin/dev`.
   - One PR per WP with **base `dev`**; never touch `main`. Merge `origin/dev` into the branch before opening the PR.
   - **Don't merge your own PR**: the owner reviews and merges. Start the next WP only after the previous one has merged, unless it has no dependency on it.
3. **Commits:** several logical commits per WP (deps/config → schema/migration → server → UI → tests → docs). No AI attribution lines.
4. **Checks before every PR:** `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` (unit + integration), `npm run build`, `npm run check:bundle`.
   - New behaviour needs tests. Bug fixes need a test that fails on the old code.
5. **PR description:**
   - Every acceptance criterion as a checkbox, with honest gaps.
   - Commands to try it (`npm run dev -- --port <slot port>`, `curl`s, test commands).
   - Close the matching GitHub issue (`Closes #N`).
6. **Never fabricate checked content:**
   - Sample courses and eval cases need the owner's review.
   - Anything AI-drafted is labelled draft / `needs_review`, never `human_reviewed` or "checked".
7. **Stop and ask the owner** (don't guess) when:
   - a WP is marked **BLOCKED**,
   - a decision isn't covered here or in the brief,
   - a dependency's license or free-tier terms are unclear,
   - something would need a paid service.
8. **Environment:** Node comes from nvm (`v22.22.3`). Homebrew's Node was removed because Homebrew no longer supports this Intel Mac; don't reinstall it.

## 3. Rules every WP must follow (from the existing code)

- **Server grades scored attempts.** Answer keys, reference solutions and explanations never reach the browser before submission. Build play payloads with `questionForPlay` / `resultOf` / `disclosureFor` (`src/server/sessions/view.ts`, `reveal.ts`).
- **The only exception is write-code exercises.** Tests are visible to the browser, results are self-reported, and they are stored as `activity_role = 'practice'` with a self-checked marker. They never feed scored evidence, exam mode, the review scheduler's independent recall, or concept independence.
- **Idempotent answers** (`submitAnswer`, `src/server/sessions/answers.ts`). Never delete or rewrite attempts. Edits create new revisions (`addRevision`, `src/server/db/repositories/questions.ts`). A revision's content is frozen once an attempt references it.
- **One playability rule:** `classifyQuestion` (`src/lib/playability.ts`). **One evidence rule:** `evidenceFor` (`src/lib/evidence.ts`). Don't re-derive either.
- **AI calls** go through `requireAi` (sign-in, AI on, **consent**) and `withAiOperation` (caps, leases, logs) in `src/server/ai/guard.ts`.
  - Add a new `AiRoute` value per feature.
  - Validate every model output with Zod.
  - Generated content runs B6 checks (`runContentChecks` / `evaluateCandidate`, `src/server/content-checks/service.ts`) and enters the review queue (`src/server/content-checks/review.ts`).
- **Ownership checks on every path** (`src/server/auth/ownership.ts`), with a cross-user 404 test per new route.
- **Migrations:** Drizzle, versioned SQL. The next free number on `dev` is **`0018`** (after `0017_repair_null_review_due_dates`). Generate on the latest `dev` and renumber if another PR lands first.
- **Timestamps** are `timestamptz`. "Today" uses `user.timezone`.
- **New per-user tables** must be added to export/delete (WP-E3) and to `docs/api.md` / `docs/learning-schema.md`.

## 4. Work packages, in order

Each WP gives the GitHub issue (existing or created in WP0), goal, design, files, acceptance criteria and tests.

### WP0: Align docs and tickets with the CS focus (no app code)
**Issue:** none, docs only.

**Steps:**
1. **`PROJECT_BRIEF.md`:**
   - §1: CS-only, first-year programming, 5 languages, students + peer tutors. Remove probability/statistics.
   - §2: add tutor-shared sets (no results visibility). Keep the exclusions (class management, tutor dashboards, leaderboards, LMS). Remove spreadsheet export.
   - §3–4: CS student problems, plus a short tutor flow.
   - §5: programming examples for F2 (loops vs recursion, list vs dict), F3 ("predict the output"), F4 (code with missing lines), and F7 (hints only, no full solutions).
   - New §5a **Exercise types** and §5b **In-browser code running** (sandbox, Py/JS first, self-checked = practice only).
   - §7: formats are DOCX, PDF, PPTX, TXT/MD and source files; remove CSV/XLSX and OCR.
   - §10–12: the browser-run exception and the new data entities.
   - §14: Phase C becomes "Code exercises and imports".
   - §15: add code-hint leakage evals, and checks that every runnable exercise's reference solution passes its own tests.
2. **`AGENTS.md` Non-negotiable rules:** add two bullets.
   - "Write-code exercises run in the browser; their results are practice evidence only and never scored."
   - "The AI never writes a full solution to an exercise."
3. **`README.md`:** the intro says CS-only first-year coding practice.
4. **GitHub (via `gh`; back up each body before editing):**
   - Rename milestone "Phase C – Formats & Mixed Practice" → **"Phase C – Code Exercises & Imports"**.
   - Close **#33** (CSV/XLSX) and **#52** (OCR) with the reason "out of scope after the CS-only refocus".
   - Rewrite the bodies of **#32 → WP-C4**, **#38 → WP-C2**, **#44 → WP-D6** from this plan.
   - Create new issues for **WP-C3, C5–C9** (Phase C) with titles from this plan.
   - Append a line "Implementation spec: `docs/IMPLEMENTATION_PLAN.md` §4 WP-xx" to every open C/D/E issue.

**Acceptance:** docs CI passes; the milestone and issue changes are visible; no app code changed.

### WP1: Editor approve must run the content checks (#102)
Implement #102 as written:
- `updateQuestion({ approve: true })` for non-`original` origins goes through the review module's approval (`approveLocked` path in `src/server/content-checks/review.ts`).
- Same refusal codes, key-conflict reason and `content_review_decisions` row as the queue.
- The editor shows the failed checks.

**Tests:** integration tests through `PATCH /api/questions/:id`, and a component test.

### WP-C1: Exercise-type registry (refactor before adding types)
**Why:** a question type is handled across about 11 files today (`enums.ts`, `question-input.ts`, `answer-key.ts`, `response.ts`, `grading/index.ts`, `answers.ts` `validateResponseShape`, `content-checks/checks.ts`, `tutor/leak.ts`, `QuestionForm.tsx`, `draft.ts`, `PlayScreen.tsx`, `sample-course.ts`, `eval.ts`). Adding 4 types without a registry will drift.

**Design:** `src/lib/exercise-types/` holds one module per type, exporting:
- `contentSchema` (the public part shown before answering)
- `answerKeySchema` (server-only)
- `responseSchema`
- `toPlay(revision)` (what the browser may see)
- `answerPhrases(key)` (for the leak check)
- labels

A server-side `src/server/grading/<type>.ts` holds the grader. Existing switch statements delegate to the registry.

**Schema:** migration adding a nullable `question_revisions.exercise jsonb` (type-specific public content: starter code, Parsons lines, tests) validated per type. `options` / `code_snippet` keep working for the existing types.

**Acceptance:**
- No behaviour change for the existing 5 types (all current tests pass).
- One table-driven test asserts every type is registered in every layer.

### WP-C2: Code rendering and trace / predict-output (rewrite #38)
- **Syntax highlighting** for all 5 languages (pick a maintained, license-compatible highlighter; prefer server-side rendering to keep the bundle small). Code blocks scroll horizontally inside the block only; check at 375px.
- **Trace exercises:**
  - Upgrade `output_prediction`: line-ending and trailing-whitespace normalization, plus an optional exact mode.
  - New variant: "value of variable X after line N" as `short_answer` with accepted answers.
  - Fill-in-the-blank code supports a `___` marker in `code_snippet` and per-blank accepted answers (existing `blanks` key).
- **Accepted-answer edge cases:** B8 drafts show valid answers the grader rejects (`len()`, "the len function", `len(items) - 1`, "Immutable."; see `evals/drafts/python/short_answer_grading.jsonl`).
  - Add per-question accepted-answer lists and an opt-in `uncertain` outcome for near-misses (never "incorrect" on doubt).
  - Put these cases in unit tests.

**Acceptance:** each type × each language has a fixture test; code is readable on mobile.

### WP-C3: Parsons problems (new issue)
- **Type `parsons`:**
  - `exercise = { lines: [{ id, text }], distractorIds: [], indentMatters: boolean }` (indent matters by default for Python).
  - Answer key `{ kind: "order", lineIds: [], indents?: number[], alternatives?: { lineIds, indents }[] }`.
  - Response `{ kind: "order", lineIds, indents }`.
- **Play:** lines are shuffled deterministically per attempt (seeded by the session item); distractors are mixed in. Drag-and-drop **and** keyboard controls (move up/down, indent/outdent, all labelled).
- **Grading:** on the server; exact match against the key or any alternative; distractors used → incorrect, with feedback.
- **Editor:** paste a solution, mark distractor lines, preview.

**Acceptance:**
- Keyboard-only completion works.
- Answer order never leaks before submission (the play payload is tested).
- An alternative valid order is accepted.

### WP-C4: Text, Markdown and source-code import (rewrite #32)
- **Extractors:**
  - TXT and Markdown (heading anchors, code fences kept as `code` blocks).
  - Source files `.py .java .c .cpp .h .js`: language from the extension; blocks per top-level function/class or per file; line anchors `{ type: "line", line }`.
  - Register in `src/server/extract/defaults.ts`. Use `registerExtractor` (`src/server/extract/registry.ts`) and the A6 limits in `src/server/extract/limits.ts`.
- **Security:** never execute imported code. Treat it as untrusted text. Sanitize Markdown rendering (no raw HTML execution).
- **Detection:** code files produce **material** (source segments) only, no questions. Markdown can use the MCQ detector (`src/server/import/mcq-detect.ts`) with `**bold**` as the answer marker.

**Acceptance:**
- Each format imports end to end with line or heading citations.
- An XSS test on Markdown.
- `GET /api/import/formats` lists the new formats.

### WP-C5: Find and fix the bug (new issue)
- **Type `bug_fix`:**
  - `exercise = { buggyCode, language }`.
  - Answer key `{ kind: "code_fix", bugLines: number[], fixes: string[] }` (one or more accepted fixed versions).
  - Response `{ kind: "code_fix", selectedLines?: number[], code }`.
- **Grading (server):**
  - Step 1, optional: which line is wrong. Graded exactly.
  - Step 2: the fix, compared after language-aware normalization (trailing whitespace, blank lines, indentation for non-Python) against any accepted fix.
  - A fix that differs from every accepted fix is **`uncertain`**, never `incorrect`, with an owner-review path (brief §12).
  - For Python/JS, after the runner exists (WP-C6), the student may run the fix against the exercise's tests as **self-checked practice**. That doesn't change the server grade.

**Acceptance:** exact fix → correct; wrong line → incorrect; different but plausible fix → uncertain; no fix text before submission.

### WP-C6: In-browser code runner, Python + JavaScript (new issue; replaces D6's approach for Py/JS)
- **Design:**
  - A Web Worker per run. Python through **Pyodide**; JavaScript in a dedicated worker (no DOM, no `fetch` or `importScripts` after start, no network).
  - Hard **time limit** (terminate the worker), output-size cap, memory guard, a **Stop** button, and stdin from the test case.
  - Lazy-load the runtime on first use with a visible loading state.
  - **Verify at implementation time** and record in `docs/code-runner.md`: Pyodide's current license (MPL-2.0 at last check), version, size and startup time; whether to self-host the files in `public/` or load from a pinned CDN URL (no paid service); and the CSP / Next.js worker setup (read the Next 16 docs on Web Workers and `new URL(..., import.meta.url)`).
- **API (client-only module):** `runCode({ language, code, tests, limits }) → { results: [{ testId, passed, stdout, stderr, timedOut }] }`. No server execution.
- Java/C/C++: `runCode` reports "not supported yet" (WP-D6 decides).

**Acceptance:**
- An infinite loop is stopped by the time limit.
- `print` / `console.log` output is captured.
- A network attempt fails.
- Works offline after the first load (if self-hosted).
- Unit tests for the harness with a fake worker, plus a Playwright smoke test in WP-E5.

### WP-C7: Write-code exercises (new issue)
- **Type `write_code`:**
  - `exercise = { language, starterCode, tests: [{ id, name, kind: "io" | "call", stdin?, args?, expected, compare: "exact" | "trimmed" | "float" }] }`. Tests are public by decision.
  - Answer key `{ kind: "reference", solution }`: server-only, never sent to the browser.
- **Authoring:**
  - When the owner saves, the editor runs the reference solution against all tests in the browser runner.
  - The save is refused unless every test passes. Record `reference_checked_at` and the runner version, so a write-code exercise is never published with broken tests.
- **Play:** a code editor (pick a maintained, accessible one; check license and bundle size), Run (all tests), test results panel, Submit.
- **Submission:**
  - The client sends the code plus per-test results.
  - The server stores an attempt with `activity_role = 'practice'`, `grading_outcome` from the reported results, and a new `attempts.checked_by` enum (`server` | `self`) set to **`self`** (migration).
  - Idempotent like every answer.
- **Evidence:**
  - The scheduler already ignores non-scored attempts (`applyAttempt`, `src/server/scheduler/core.ts`). Keep it that way.
  - Results and progress show "self-checked" separately.
  - Exam mode and course `exam` sessions **exclude** write-code exercises (planner `src/server/planner/index.ts`).
- **Reference solution:** visible only after the student has submitted at least once (or ended the session), through `disclosureFor`. The AI never generates one for the student (WP-C8).
- Java/C/C++ write-code exercises: show the description and starter code with "running isn't available for this language yet", and are excluded from sessions until WP-D6 enables a runner.

**Acceptance:**
- The reference solution never appears in any payload before the first submission (API test).
- A broken reference solution can't be saved.
- Attempts are `practice`/`self`.
- An exam session contains no write-code items.

### WP-C8: AI tutor never writes full solutions (new issue)
- **Change the tutor** (`src/server/tutor/help.ts`, `src/lib/schemas/assistance.ts`, prompt in `buildPrompt`):
  - For code exercises, "Show the full explanation" explains the approach and the concepts **without solution code**.
  - "Show a similar example" uses a **different** problem, which can contain code.
  - The system prompt forbids writing the exercise's solution.
- **Leak check** (`src/server/tutor/leak.ts`): add a code-similarity check. Normalized token overlap with the reference solution, Parsons key lines, or the bug fix beyond a threshold means refuse, then fall back to a weaker reviewed hint (existing fallback path).
- **Full solution:** comes only from the owner-written answer (`resultOf`), after an attempt.
- **Evals:** add hint-leakage cases for code to the B14 draft set (`evals/drafts/`), marked draft.

**Acceptance:**
- A model output that pastes the reference solution is refused (unit test with a mocked provider).
- `why_wrong` points at the bug without producing the corrected program.

### WP-C9: Shared practice sets, tutor to students (new issue)
- **Tables:** `shared_sets (id, owner_id, question_set_id, code unique, title, created_at, revoked_at)`. Add `question_sets.origin` value `'shared'` and `question_sets.shared_set_id`.
- **Publish:** the owner publishes a set. A short join code plus link `/join/<code>` (unguessable: ≥ 10 random characters).
  - **Only playable, approved revisions** are shared (`classifyQuestion` = playable).
  - Excluded or needs-review questions are left out, and the owner is told how many.
- **Join:** a signed-in student adds a **copy** into a course of their choosing (or a new course).
  - Reuse the per-user copy pattern from `src/server/samples/loader.ts`.
  - Copy images by duplicating the bytes into the student's storage (image rows are owner-scoped with unique `storage_key`).
  - Idempotent per student and set.
- **Revoke:** stops new copies; existing copies stay with the students.
- **No data flows back:** no student list, no results. Write this down in `docs/api.md` and test it (the owner's API exposes no student info).

**Acceptance:**
- Join twice → one copy.
- Revoked code → 404.
- A copy is fully independent (editing the original doesn't change it).
- Cross-user tests.

### WP-C10: Content jobs (#29)
As specified in #29 plus its "Updates" sections. Long imports (PDF/PPTX) and AI generation run as resumable bounded steps. Each AI step goes through `withAiOperation` and checks consent for the job owner.

### WP-C11: PDF import (#30)
As #30: pdfjs-dist, page anchors, an image-only page warning, `storeExtractedImages` for kept images. Uses jobs for large files.

### WP-C12: PPTX import (#31)
As #31: slide order from relationships, slide anchors, notes as separate blocks.

### WP-C13: Import UI (#34)
As #34, **minus** CSV/XLSX column mapping, **plus** code files.
- Ask: question bank / notes / both.
- Source preview with page, slide and line anchors.
- Job progress, retry and cancel.

### WP-C14: Generate exercises from material (#35)
- As #35 plus its update notes: source-linked, B6 checks, review queue.
- Generated **write-code** exercises must include tests and a reference solution that **pass in the runner** before they can be approved. The review UI runs them in the browser, and approval is refused otherwise.
- Generated Parsons and bug-fix exercises use their own server graders' validation.
- The AI never shows reference solutions to students (WP-C8).

### WP-C15: Concepts and contrasts (#36)
- As #36 plus its notes (extend the B1 `concepts` table).
- CS examples: loops vs recursion, list vs dict vs set, `==` vs `is`, pass-by-value vs pass-by-reference, off-by-one ranges.
- Fill `concept_evidence` from scored first tries only.

### WP-C16: Mixed practice (#37)
As #37 plus its notes: extend the B3 planner with `mixed`, include method-choice items, and **exclude self-checked items from scored evidence**.

### WP-D1 – WP-D5: Guided learning (#39–#43)
Implement as written, with the CS adaptations:
- **D1 worked solutions:** steps are code fragments with explanations. Validate steps deterministically where possible (for Python/JS, run the assembled solution in the runner during authoring).
- **D2 faded examples:** hide lines of a worked solution. The student fills them as fill-in-the-blank or Parsons sub-tasks (reuse WP-C2/C3 graders). Restore support after repeated misses. Entry from the tutor's "Show a similar example".
- **D3 variants:** code templates with parameters, and the answer recomputed **by running the template's reference program in the runner** (Python/JS) or by a declarative evaluator. Never copy the parent's answer. Replaces or validates A26's "Vary numbers".
- **D4 prequestions:** "predict what this prints" before the section. `activity_role = prequestion`, never scored.
- **D5:** UI for D2 and D4.

### WP-D6: Java / C / C++ in-browser running, research + go/no-go (rewrite #44). Partly BLOCKED.
- **Research per language:** find maintained, license-compatible in-browser options (e.g. WebAssembly toolchains or JVMs). For each, measure download size, startup time, compile+run time on 10 exercises from the sample courses, and correctness.
- **Write** `docs/code-runner.md` with a recommendation per language. **Stop:** the owner decides per language.
- **Only after the owner approves a language:** add it behind the WP-C6 `runCode` interface and enable its write-code exercises.

### WP-E1: Progress page (#45)
As #45 plus its notes. Show scored and **self-checked** evidence separately, per exercise type and per concept (after WP-C15).

### WP-E2: Report content and dispute grading (#46)
As #46 plus its notes. Overrides go through the scheduler's normal path. Reported questions leave practice. Covers the new types, including disputing an `uncertain` bug fix.

### WP-E3: Export and delete account data (#47)
As #47 plus its notes. Also include `shared_sets`, the student's shared copies, write-code attempts, and AI logs and consents. Delete in an order the foreign keys allow.

### WP-E4: Accessibility and mobile (#48)
As #48, with extra attention to:
- the code editor
- Parsons keyboard controls
- test result panels
- runner loading and stop states
- reduced motion

### WP-E5: Playwright end-to-end suite (#49)
As #49 plus its notes, plus:
- Run Python and JavaScript in the browser (pass, fail, timeout).
- A Parsons exercise by keyboard.
- Bug-fix outcomes (correct / incorrect / uncertain).
- Share → join → independent copy.
- The tutor refuses to give a full solution.
- Exam mode has no write-code items.

### WP-E6: Hosted profile (#50)
As #50 plus its notes, plus:
- Runner assets (Pyodide) hosting and caching headers.
- Document `AUTH_DISABLED` as local-only.
- **Do not deploy or create external accounts.** Write the steps for the owner.

### WP-E7: Release gates and docs (#51)
As #51 plus its notes. Gates also cover: zero full-solution leaks in the code-hint eval set, and every published write-code exercise has `reference_checked_at`.

### BLOCKED on the owner (don't fake these)
- **#103 (B14):** owner-checked eval cases and the live model comparison.
- **Sample-course content:** the owner refines the AI-drafted YAML. Agents may add *draft* exercises of the new types to the sample YAML, only as `needs_review`.
- **WP-D6:** per-language decisions.
- **Deployment:** the owner creates the accounts and runs the deploy.

## 5. Suggested order and parallelism
1. **WP0** → **WP1** → **WP-C1** (registry). Everything else depends on C1.
2. Then two lanes, one per dev slot:
   - **Lane 1:** C2 → C3 → C5 → C8 → C15 → C16
   - **Lane 2:** C6 → C7 → C4 → C10 → C11 → C12 → C13 → C14 → C9
3. **D1 → D2 → D3 → D4 → D5** (D3 needs C6). **D6** research can run any time after C6.
4. **E1, E2, E3, E4** in any order → **E5** → **E6** → **E7**.

After each phase finishes, the owner merges `dev` → `main`.

## 6. Verification for the whole app (final check, WP-E7)
- A fresh clone on a machine with only Node + Postgres:
  - `npm ci && npm run db:migrate && npm run dev` works.
  - `AI_PROVIDER=disabled` works fully, except AI features show a clear "off" state.
- **Student journey** (desktop and 375px):
  - Sign up → load a sample course or join a shared set.
  - Import slides and a `.py` file.
  - Today's session with trace, Parsons and bug-fix items, plus help.
  - Write-code practice in Python and JS (run, fail, fix, pass).
  - Results show scored vs self-checked.
  - Next day, review items come back.
- **Tutor journey:** create or import a set → approve → publish → share code → a student joins → the tutor sees no student data.
- **Security:**
  - no answer keys or reference solutions before submission
  - imported code never executed on the server
  - runner time limit and no network
  - cross-user 404s
  - `check:bundle` passes
- **AI:** consent gating, caps, the paused state, hints never contain full solutions, and the reviewed-hint fallback.
