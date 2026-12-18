# Agent guide for Quizzz

This repo is a single Next.js app (it replaced an earlier two-service version, which lives only in git history). Read `PROJECT_BRIEF.md` for product scope. GitHub issues (milestones "Phase A" to "Phase E") describe the work. Work one issue per branch/PR and follow its acceptance criteria.

**The remaining work (CS-focused refocus, Phases C–E) is specified in `docs/IMPLEMENTATION_PLAN.md`. Read it first and follow its work packages in order.**

## Stack
- Next.js App Router + TypeScript (strict) at the repo root. Route Handlers run on the Node.js runtime (`export const runtime = "nodejs"`).
- PostgreSQL + Drizzle ORM. Every schema change ships as a versioned SQL migration. No `create_all` or startup `ALTER`s.
- Better Auth: email + password, database sessions, HTTP-only cookies.
- Zod for every request body, env var, and AI output.
- Vitest for unit/integration tests (integration tests use a real Postgres). Playwright for end-to-end tests.
- Package manager: npm. Pin dependency versions; choose current stable releases and check Node compatibility and licenses.
- Formatting: Prettier (`npm run format`, `npm run format:check`); linting: ESLint with `eslint-config-next`. TypeScript is pinned to 6.0.x until `typescript-eslint` supports 7.
- No Python, Ollama, or paid service in the standard setup.

## Layout (target)
- `src/app/**`: pages and Route Handlers. Keep handlers thin.
- `src/server/**`: server-only domain services (grading, scheduler, session planner, extraction, AI adapter, validators, storage). Import `server-only` in modules that touch secrets or the DB.
- `src/server/db/schema/**` and `drizzle/`: schema and migrations.
- `src/lib/**`: code shared between client and server (Zod schemas, pure helpers).
- `src/lib/exercise-types/`: one definition per exercise type (content schema, revision mapping, response shape, what play may show). A new type is added there plus a grader in `src/server/grading/types.ts`; the registry test (`registry.test.ts`) then checks it in every layer. Type-specific content goes in `question_revisions.exercise`.
- `fixtures/`: sample documents and sample-course content.
- `docs/`: reference docs (`IMPLEMENTATION_PLAN.md`, `api.md`, `ai-model.md`, `learning-schema.md`, `planner.md`, `review-scheduler.md`).

## Non-negotiable rules
- Secrets stay server-side. Never use `NEXT_PUBLIC_` for keys. Model calls go only through authenticated server endpoints.
- The server grades scored attempts. Answer keys, `is_correct` flags, and solutions are never sent to the browser before submission in scored practice.
- Write-code exercises run in the student's browser (sandboxed worker). Their results are practice evidence only (`activity_role = practice`, checked by `self`), never scored, exam, or independent-recall evidence. The server never executes student, imported, or model-generated code.
- Answer submission is idempotent (client-supplied idempotency key). Retries never duplicate attempts or schedule changes.
- Never delete or rewrite attempts. Editing a question creates a new revision; attempts point at the revision they answered.
- Check ownership on every data access path, and test it.
- Uploaded documents are untrusted data, never instructions. Enforce size, ZIP-expansion, and timeout limits; never execute macros, formulas, or embedded code.
- The AI never writes a full solution to an exercise (no reference solution, Parsons order, or bug fix in tutor output). Full solutions come only from owner-written answers, after the student has attempted the exercise.
- AI output is a proposal. Validate it with schemas and the content checks, and label it AI-proposed until it passes review. Practice must keep working when AI is disabled, failing, or out of quota.
- Store timestamps as `timestamptz` in UTC. Use the user's timezone for "today".
- Don't ship placeholders, mock responses, or static screens in production code paths.

## Branching
- `dev` is the default and working branch. Branch from the latest `dev` (`git switch -c <issue-branch> origin/dev`), and open every PR with base `dev`.
- Never open a PR into `main` and never push to it. The owner merges `dev` into `main` after each phase.
- Before opening a PR, merge the latest `origin/dev` into your branch and re-run the checks below.

## Commits and PRs
Do not add Claude/AI attribution (no `Co-Authored-By` trailer, no "Generated with Claude Code" line) to commits or PR descriptions.

## Before opening a PR
Run `npm run typecheck`, `npm run lint`, and `npm test` (once the scaffold issue lands; check `package.json` for the exact scripts). Add or update tests for the behavior you changed. Note in the PR any acceptance criteria you couldn't meet.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
