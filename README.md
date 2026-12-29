# Quizzz

Quizzz is a coding-practice app for first-year computer science students (Python, Java, C, C++, JavaScript) and the peer tutors who support them. Import your course questions and materials (or write exercises), practise in server-graded sessions you can pause and resume, come back to due reviews, and optionally get AI hints that never hand over a full solution. The remaining build plan is in `docs/IMPLEMENTATION_PLAN.md`. Every question keeps its history: editing creates a new revision, and past attempts always point at the version you answered.

It is a single [Next.js](https://nextjs.org) app (App Router, TypeScript) with PostgreSQL, Drizzle ORM and Better Auth. There is no Python, no separate API server, and no paid service in the standard setup. AI is optional and off by default.

## Prerequisites

- **Node.js 22.12 or newer** (LTS) and npm
- **Docker** (easiest way to get PostgreSQL 16), or a local PostgreSQL 16+ you can create databases in

## Quick start

```sh
git clone <this repository> quizzz && cd quizzz
cp .env.example .env.local        # then set BETTER_AUTH_SECRET (see below)
docker compose up -d db           # PostgreSQL on localhost:5432 (creates quizzz and quizzz_test)
npm ci
npm run db:migrate                # applies the versioned SQL migrations in ./drizzle
npm run dev                       # http://localhost:3000
```

Generate the secret with `openssl rand -base64 32` and paste it after `BETTER_AUTH_SECRET=` in `.env.local`. Open <http://localhost:3000>, create an account, and you are in. Health check: <http://localhost:3000/api/health>.

**Port 5432 already in use?** Start the database on another port and match `DATABASE_URL`/`TEST_DATABASE_URL`:

```sh
DB_PORT=5433 docker compose up -d db
# .env.local: DATABASE_URL=postgres://quizzz:quizzz@localhost:5433/quizzz
```

**Upgrading from the old version?** It used a container named `quizzz-db` and a volume `quizzz_db_data`. The new setup does not reuse them (your old data is untouched). If that old container is running and holding port 5432, stop it with `docker stop quizzz-db` or use `DB_PORT` as above.

**No Docker?** Create the databases yourself (`createdb quizzz`, `createdb quizzz_test`) and point `DATABASE_URL` at them.

**Everything in containers:** `docker compose up` starts PostgreSQL, applies migrations, and runs the dev server on port 3000 (first start installs dependencies, so it takes a minute).

## Configuration

Copy `.env.example` to `.env.local`. Next.js, `npm run db:migrate`, `npm run samples:load` and `npm run test:integration` all read it; variables already set in your shell win. Nothing here is a secret by default, and **secrets are never exposed to the browser** (no `NEXT_PUBLIC_` variables are used).

| Variable | Required | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string for the app. |
| `BETTER_AUTH_SECRET` | yes | Signs sessions. At least 32 characters; keep it private. |
| `BETTER_AUTH_URL` | yes | Public URL of the app, for example `http://localhost:3000`. |
| `STORAGE_DIR` | with local storage | Private folder for uploaded documents (default `./storage`). Never web-served. |
| `STORAGE_DRIVER` | no | `local` (default) or `supabase`. With `supabase`, set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (and optionally `SUPABASE_BUCKET`). See [docs/deployment.md](docs/deployment.md). |
| `AUTH_DISABLED` | no | Local use only: `true` skips login and uses a built-in local user (the app opens straight to the home page). Off by default, and the server refuses to start with it when `NODE_ENV=production`. Everything you create belongs to that one local user, not to an account you sign up with. |
| `AI_PROVIDER` | no | `disabled` (default) or `gemini`. |
| `GEMINI_API_KEY` | no | Server-only key for Gemini. Without it, `gemini` behaves as `disabled`. |
| `GEMINI_MODEL` | no | Model id. Defaults to a free-tier model, see [docs/ai-model.md](docs/ai-model.md). |
| `AI_REQUESTS_PER_MINUTE` | no | Per-user AI operations per minute (default 10). |
| `AI_REQUESTS_PER_HOUR` | no | Per-user AI operations per UTC hour (default 30). |
| `AI_REQUESTS_PER_DAY` | no | Per-user AI operations per UTC day (default 100). |
| `AI_GLOBAL_REQUESTS_PER_DAY` | no | AI operations per UTC day for the whole app (default 500). |
| `AI_MAX_CONCURRENT_CALLS` | no | AI operations running at once across all app instances (default 2). |
| `AI_MAX_INPUT_CHARS` | no | Longest prompt (messages plus system text) sent to the model (default 100000). |
| `AI_MAX_OUTPUT_TOKENS` | no | Upper bound on the output tokens any call may ask for (default 4096). |
| `MAX_UPLOAD_BYTES` | no | Upload size limit (default 10 MB). |
| `IMPORT_SYNC_MAX_BYTES` | no | Uploads larger than this are read by a content job in steps (default 2 MB). See "Background jobs". |
| `AUTH_RATE_LIMIT_MAX` | no | Sign-in/sign-up attempts per minute per client (default 10). |
| `DB_POOL_MAX` | no | Database pool size (default 5). |
| `SAMPLES_DIR` | no | Sample course folder (default `fixtures/sample-courses`). |
| `TEST_DATABASE_URL` | for tests | Dedicated database for integration tests; never `DATABASE_URL`. |

The `AI_*` limits are limits of this app, not of the AI provider. Set them within the quota of your own Gemini key. See [docs/ai-model.md](docs/ai-model.md) for how they behave.

### AI: disabled vs Gemini

- **Disabled (default).** The AI panel says AI is off and everything else works, including import, editing and practice. AI routes answer `503 ai_unavailable`.
- **Gemini.** Set `AI_PROVIDER=gemini` and `GEMINI_API_KEY` (a free-tier key from Google AI Studio is enough). Calls are made by the server only, are rate limited per user, and their output is only ever a *proposal*: generated questions are saved excluded and unreviewed until you approve them. If the free quota runs out, AI routes return `429 ai_quota_exceeded` and practice keeps working; the app never switches to a paid model by itself.
- **Rewriting.** On the edit page each question can be rephrased, given different numbers, or given an explanation. You see the original and the proposal side by side; saving a proposal changes nothing, and it only becomes a new version (or a new question) after you tick that you have checked it. Varied numbers stay "needs review" until then.
- **Data use.** With the Gemini free tier, content you send (question text, the context of your question set) is processed by Google and, under Google's free-tier terms, may be used to improve their products. Do not enable AI for material you are not allowed to share. Disabled mode sends nothing anywhere.

## Using the app

| Page | What it does |
| --- | --- |
| `/sign-up`, `/sign-in` | Better Auth email + password. Sessions live in HTTP-only cookies. |
| `/` | "Today": pick a course, a 5, 10 or 20 minute plan, and start or resume today's session (or exam practice). Below it: your courses, recent question sets, any practice session you can resume, and "Explore a sample course" (hidden when no samples exist). |
| `/courses/:id` | Course details, question sets (with counts), imported materials, import entry. |
| `/courses/:id/import` | Upload a document. The picker lists exactly the formats the server supports. |
| `/imports/:id` | Review detected questions: fix flagged items, accept or exclude, then publish. Unresolved answers are marked; those questions are added excluded until you set an answer. |
| `/question-sets/:id/edit` | Question editor (every save creates a new revision, and a question can show one picture), AI panel, past sessions. Filter with `?filter=needs-review`, `no-answer` or `excluded`. The assistant box understands edit commands ("rename this set to ...", "add a question", "update question 2", "remove question 3", "shuffle the questions", "shuffle the choices", "create a set called ...") with or without AI; each shows a preview and waits for you to confirm. |
| `/question-sets/:id/play/:sessionId` | Practice. Reloading resumes where you were. Pick the feedback style when you start: after each answer, only at the end (with a review afterwards), or retry wrong answers once (the correct answer stays hidden until the retry). |
| `/sessions/:id` | A planned review or exam session over a whole course, with help beside the question (a drawer on narrow screens; none in exam practice) and a results report when it ends. Reloading resumes where you were. |
| `/try` | A scratchpad to run Python, JavaScript or C. Code boxes across the app have line numbers, colours and automatic indenting; Tab indents (Esc then Tab leaves the box) and Ctrl+Enter runs. |
| `/settings` | Display name, email, timezone, password. |

With `AI_PROVIDER=disabled` the AI panel says so and everything else works. The play screen never receives answer keys before you submit an answer.

Component and state tests: `npx vitest run src/components`. The main flow (sign up, import, fix, publish, practise, finish) is also covered at handler level in `src/app/journey.integration.test.ts`.

Text that is not saved (a question, a worked solution, an edit on the import review, a feedback message) is asked about before it is dropped: on reload or close, on links, on Back and Forward, and on buttons that move on. Cancel discards without asking. Back and Forward inside the app are not asked about in browsers without the Navigation API (Safari before 26.2, Firefox before 147); they work there as usual.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Run, build, and serve the app |
| `npm run db:migrate` | Apply SQL migrations (idempotent; the app never changes the schema at startup) |
| `npm run db:generate` | Create a migration after editing `src/server/db/schema` |
| `npm run db:studio` | Browse the database |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | Static checks |
| `npm run test:unit` | Unit and component tests, no database needed |
| `npm run test:integration` | Integration tests against `TEST_DATABASE_URL` (each test is rolled back) |
| `npm test` | Both |
| `npm run e2e` | Build, then browser tests (accessibility, phone widths, keyboard) against `TEST_DATABASE_URL`. Uses the installed Google Chrome; CI installs Chromium |
| `npm run samples:validate` | Validate sample course fixtures (also runs in CI) |
| `npm run samples:load -- <language> --email <email>` | Copy a sample course into an account |
| `npm run errors` | List the crashes the app has recorded. See [docs/error-reports.md](docs/error-reports.md) |
| `npm run worker` | Run background content jobs (large imports). Optional: see "Background jobs" |
| `npm run check:bundle` | After `npm run build`, fail if a secret appears in browser-visible output: `.next/static` and the prerendered pages (`.html`, `.rsc`, `.body`, `.meta`) under `.next/server/app`. Also fails if there is nothing to scan |

## Background jobs

Large uploads (over `IMPORT_SYNC_MAX_BYTES`) are not read during the upload. They become a **content job** stored in the database and read in short steps: extract the file, save its passages a batch at a time, then find the questions. Each step saves where it got to, so nothing depends on work continuing after an HTTP response ends.

There are two ways to run the steps, and both can be used at once:

- **Local profile: a worker.** Run `npm run worker` next to `npm run dev`. It claims jobs under a lease (`FOR UPDATE SKIP LOCKED`), so several workers never run the same step. Ctrl+C stops it after the current step. If it is killed mid-step, the lease runs out (2 minutes) and the next run resumes from the last saved step.
- **Hosted profile: no worker.** While the import screen is open, the browser calls `POST /api/jobs/:id/advance`, which runs one step inside that request (each step fits well within `maxDuration` = 60 s). Leaving the page pauses the job, and coming back resumes it.

A failing step is retried up to 3 times with backoff (5 s, then 20 s). A file that cannot be read fails at once, with the reason shown on the import. The import screen has a Cancel button.

## Sample courses

Ready-made courses (one per language) a student can copy into their account. The questions are AI-drafted and start as "needs review", so a student sees none in practice until they are approved; see [fixtures/sample-courses/README.md](fixtures/sample-courses/README.md) for the format and how to add one. With none present, the app shows none.

## Limitations

- **Imports:** DOCX, text PDF, PPTX, TXT, Markdown and source files (`.py`, `.java`, `.c`, `.cpp`, `.h`, `.js`). No scanned or image-only pages (no OCR), spreadsheets or notebooks. Detected questions can be wrong, so you review them before publishing.
- **Running code:** Python, JavaScript and C, in your browser. Those results are your own practice record ("self-checked"), never a score. Java and C++ cannot be run. The C compiler is a large first download (about 30 MB), does not catch every memory mistake (see `docs/code-runner.md`), and has not been tried on a phone.
- **No accuracy guarantee:** AI text can be wrong. No AI model has passed this project's evaluation yet (see [docs/release-gates.md](docs/release-gates.md)), and AI is off by default.
- **Free tiers:** the hosted setup runs on free plans with size and usage limits, pauses when unused, and is not a backup. See [docs/deployment.md](docs/deployment.md).
- **Tested in:** desktop Chrome and an emulated phone. Not yet tried with a screen reader or on a real phone.

## Project layout

- `src/app/**` pages and Route Handlers (kept thin)
- `src/server/**` server-only services: grading, sessions, import, extraction, AI adapter, storage
- `src/lib/**` code shared by browser and server (Zod schemas, pure helpers)
- `src/server/db/schema` and `drizzle/` schema and SQL migrations
- `fixtures/` sample documents and sample courses, `docs/` reference docs
- [docs/api.md](docs/api.md) the HTTP API with curl examples; [AGENTS.md](AGENTS.md) engineering rules; [PROJECT_BRIEF.md](PROJECT_BRIEF.md) product scope

Before opening a pull request run `npm run typecheck && npm run lint && npm test`.
