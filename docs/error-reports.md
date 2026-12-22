# Error reports

The app records its own crashes in its database, so the owner hears about them without waiting for a
student to say so. No outside service is involved.

```bash
npm run errors                          # the latest 50, newest first
npm run errors -- --clear <id>          # one you have fixed (or: all)
DATABASE_URL="..." npm run errors       # the hosted database
```

Nothing is sent to you: run the command now and then, and after each release.

## What is recorded

| Where | How |
| --- | --- |
| A page crashes in the browser | `src/instrumentation-client.ts`, `error.tsx` and `global-error.tsx` → `POST /api/errors` |
| Python or the C compiler fails to load | `onLoadFailure` in `src/lib/runner/runner.ts` |
| An API route fails unexpectedly (a 500) | `handleRoute` in `src/server/http/errors.ts` |
| A page fails while rendering on the server | `onRequestError` in `src/instrumentation.ts` |
| A step of a content job fails | `src/server/jobs/runner.ts` |

The same crash is one row (`app_errors`) with a count, the first and last time, the page or route,
the latest browser ("Safari 19 on iOS") and, on Vercel, the commit.

**Not recorded:** expected refusals (401, 404, validation), a student's own program failing,
browser extensions, and browser crashes while signed out, such as on the sign-in page. When the
database itself is down, the server log is the only record.

## Privacy

No user id, address, request body or answer is stored. Before a message is saved, text in double
quotes, email addresses, ids, long tokens, query strings and invitation codes are removed, and a
failed query keeps its code and SQL without its values (`src/server/app-errors/describe.ts`). This
is pattern matching: an unusual message could still hold something personal, so treat the list as
private.

## Limits

One person's browser can report 30 errors an hour (counted per server process) and 10 per page
load. Each source keeps its 500 most recent rows, and rows not seen for 90 days are removed.
