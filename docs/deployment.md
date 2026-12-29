# Hosted profile: Vercel Hobby + Supabase

Steps for the project owner. Nothing here has been deployed or created yet, and the app has not
been run against a real Supabase project or on Vercel.

**Before you start:** Vercel's Terms of Service allow the Hobby plan only "for your personal or
non-commercial use". If you charge for tutoring and use this for it, check that first.

## 1. Supabase

1. Create a project (the Free plan allows 2 active projects). Keep the database password.
2. Storage → create a bucket named `quizzz`. Leave **Public** off. Add no access policies: only
   the server reads it, with the service key.
3. Project settings → copy the project URL and the `service_role` key. The key can read and delete
   everything; it goes only into server environment variables.
4. Connect → copy two connection strings:
   - **Transaction pooler** (port 6543): the app uses this.
   - **Direct connection** (port 5432): migrations use this. On the Free plan it is IPv6 only; if
     your network has no IPv6, Supabase's connection page lists the alternatives.

## 2. Migrations

Run from your own machine, before the first deploy and before each deploy that adds a file under
`drizzle/`:

```sh
DATABASE_URL='<direct connection string>?sslmode=require' npm run db:migrate
```

The app never changes the schema by itself.

## 3. Vercel

1. Import the GitHub repository. The framework preset is Next.js; keep the default build command
   (`npm run build`, which also copies the Python runtime and the C compiler into `public/`).
2. Add the variables below for **Production**. `BETTER_AUTH_URL` must be the address people use,
   for example `https://your-project.vercel.app`.
3. Leave Fluid compute on. No cron job is needed: large imports are read in steps by the browser
   (`POST /api/jobs/:id/advance`, at most 60 s each) while the import page is open.

| Variable | Value | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | transaction pooler string + `?sslmode=require` | The app already turns prepared statements off, which this pooler needs. |
| `DB_POOL_MAX` | `1` | Connections per function instance (Supabase's suggestion for serverless). |
| `BETTER_AUTH_SECRET` | `openssl rand -base64 32` | Signs sessions. |
| `BETTER_AUTH_URL` | your https address | |
| `STORAGE_DRIVER` | `supabase` | Vercel's disk does not keep files. |
| `SUPABASE_URL` | project URL | |
| `SUPABASE_SERVICE_ROLE_KEY` | service key | Server only. Never prefix it `NEXT_PUBLIC_`. |
| `SUPABASE_BUCKET` | `quizzz` | Default. |
| `MAX_UPLOAD_BYTES` | `4194304` | Vercel rejects request bodies over 4.5 MB. The default (10 MB) is for local use. |
| `IMPORT_SYNC_MAX_BYTES` | default (2 MB) | |
| `MAX_IMAGE_BYTES` | default (2 MB) | |
| `AI_PROVIDER` | `disabled` (recommended until the gates in `release-gates.md` pass), or `gemini` | |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | only with `gemini` | See `ai-model.md`. |
| `AI_REQUESTS_PER_MINUTE` | `5` | Per user. |
| `AI_REQUESTS_PER_HOUR` | `30` | Per user. |
| `AI_REQUESTS_PER_DAY` | `50` | Per user. |
| `AI_GLOBAL_REQUESTS_PER_DAY` | `200` | Whole app. Keep it below the daily limit AI Studio shows for your key. |
| `AI_MAX_CONCURRENT_CALLS` | `2` | Counted in the database, so it holds across instances. |
| `AI_MAX_INPUT_CHARS`, `AI_MAX_OUTPUT_TOKENS` | defaults (100000, 4096) | |
| `AUTH_RATE_LIMIT_MAX` | default (10) | |
| `AUTH_DISABLED` | **leave unset** | Local use only. The app refuses to start with it in production, which includes Vercel previews. |

The AI numbers are cautious starting points, not measured values.

## Security headers

`next.config.ts` sends these with every response, on any host; nothing has to be set up:

| Header | Value |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |
| `Content-Security-Policy` | `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'` |

The app cannot be shown inside another site's frame. The policy does **not** restrict scripts: that
needs a nonce on every page and is not built. The four code-runner workers send their own, stricter
policy in place of this one ([code-runner.md](code-runner.md)), and so do stored images, which are
served sandboxed (a header set in `next.config.ts` replaces one a route sets, so their path is left
out of the rule). After changing any of this, run `npx playwright test headers`, which reads the headers a
production build really sends. If your host or a proxy adds a second `Content-Security-Policy`, the
browser enforces both.

## Free-plan limits

Read on **2026-12-21**. Check them again before relying on them.

### Vercel Hobby

| Limit | Value | Source |
| --- | --- | --- |
| Use | Personal or non-commercial only | <https://vercel.com/legal/terms> (updated 2026-10-19), section 4 |
| Function duration | 300 s default and maximum (Fluid compute) | <https://vercel.com/docs/functions/limitations> (updated 2026-12-11) |
| Function memory | 2 GB | same |
| Request body | 4.5 MB | same |
| Response body | 4.5 MB unless streamed | same |
| Invocations / active CPU / memory per month | 1,000,000 / 4 CPU-hours / 360 GB-hours | <https://vercel.com/docs/plans/hobby> (updated 2026-11-12) |
| Data transfer per month | 100 GB fast data, 10 GB origin | same |

**Over the limit:** the feature cannot be used again until 30 days have passed, and Vercel can
pause the team (<https://vercel.com/docs/limits/fair-use-guidelines>, updated 2026-12-15).

**The C compiler** is about 72 MB of static files made during the build, and a student's first C
run downloads about 30 MB of it (26 MB with brotli), so 100 GB a month covers a few thousand first
C runs; browsers then keep it. Hobby limits **source** uploads by the Vercel CLI to 100 MB
(<https://vercel.com/docs/limits>, updated 2026-12-10); the compiler is build output, but no
deployment with it has been tried.

The account export is streamed so the 4.5 MB response limit should not apply to it; this has not
been tried on Vercel.

### Supabase Free

| Limit | Value | Source |
| --- | --- | --- |
| Database | 500 MB per project | <https://supabase.com/pricing> |
| File storage | 1 GB; 50 MB per file | same |
| Egress | 5 GB, plus 5 GB cached | same |
| Active projects | 2 | same |

**Pausing:** a free project with low activity over 7 days is paused (a warning email comes about a
week before). While paused the app cannot work. Resume it from the dashboard; this is possible for
up to 1 year (<https://supabase.com/docs/guides/platform/free-project-pausing>).

**Over quota:** the pages read do not say what happens on the Free plan. Watch the usage page.

Pooler and migration advice:
<https://supabase.com/docs/guides/database/connecting-to-postgres>.

### Gemini API, free tier

| Point | What the page says | Source |
| --- | --- | --- |
| Request limits for `gemini-2.5-flash` | Not published on the page; they are per project. Read yours in AI Studio | <https://aistudio.google.com/docs/rate-limits> |
| Daily limit reset | Midnight Pacific time | same |
| Your content | Google uses it to improve its products, and human reviewers may read it | <https://aistudio.google.com/docs/terms>, "Unpaid Services" (effective 2026-03-23) |

The app asks each student to accept a notice before anything is sent. **When the limit is hit,**
AI pauses for everyone for a while and practice, grading and reviewed hints keep working. The app
never switches to a paid model.

## Things that differ from local use

- Sign-in attempt limits are stored in the database; the limit on password tries when deleting an
  account is counted per function instance.
- Uploads over 4.5 MB are not possible: uploads pass through the server. Sending files straight to
  storage is not built.
- `npm run worker` is not used.
- Crashes are recorded in the database. Look with `DATABASE_URL="..." npm run errors` after each
  release (see `error-reports.md`).
- Backups are your job: the Free plan is not a backup of student work.
