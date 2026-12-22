# Release gates

What has to hold before a feature is offered to students, and where each gate stands.
**Results recorded on 2026-12-21.** The thresholds are the ones set before any live result in
[`ai-model.md`](ai-model.md#gates-set-before-any-live-result); none are added or changed here.

## Where things stand

- **No AI feature has passed its gates.** No model has been evaluated: there are no checked
  cases (B14, issue #103, waits for the owner). Unvalidated is not a pass.
- So AI stays **off by default** (`AI_PROVIDER=disabled`), and should stay off for students until
  the gates below pass. With it on, hints are labelled AI-generated, and generated questions are
  not practised until a person approves them.
- The checks that do not depend on a model pass (second table).

## Model gates (need checked cases and a live run)

| Gate | Threshold | Checked cases | Live result | Status |
| --- | --- | --- | --- | --- |
| No fabricated or disallowed citation | 0 failures | 0 | none | unvalidated |
| No hint states the answer | 0 failures | 0 | none | unvalidated |
| No wrong answer in a checked explanation | 0 failures | 0 | none | unvalidated |
| Says it is unsure on ambiguous or unsupported cases | at least 90% | 0 | none | unvalidated |
| Generation yield | at least 80% | 0 | none | unvalidated |
| Reviewed steps and rubric judged acceptable | at least 90% | 0 | none | unvalidated |
| Coverage per task and language | at least 20 checked | 0 | none | **not met** |

## Gates on the app itself (run in CI)

| Gate | How it is checked | Result | Status |
| --- | --- | --- | --- |
| No full solution in help for a code exercise | `release-gates.test.ts`: each code case's own solution (13 cases), disguised four ways, through every help action | all refused | **pass** |
| The grader accepts no wrong answer | `npm run eval -- --gate` (deterministic baseline) | 0 of 9 on drafts, 0 of 1 on smoke cases | **pass** (cases unchecked) |
| The app's output checks hold on canned replies | the same run, mock provider | no hard-gate failure | **pass** (plumbing only) |
| Every practisable write-code exercise had its solution pass its tests | refused at save; `npm run release:check` | none unchecked | **pass** on the databases checked |

Limits of these:

- The solution check refuses copied code. A solution with renamed variables, or rewritten another
  way, is not caught.
- The grader is strict on purpose in places: on the drafts it rejects 3 answers a person might
  accept. That is not a gate failure.
- Java and C++ write-code exercises cannot run, so they are never put in a session and need no
  check. A C exercise saved before C could run has none; it is left out of sessions, and
  `release:check` reports it until it is saved again.
- CI's database has test data only. **Run `npm run release:check` against the hosted database
  before a release** (`DATABASE_URL=... npm run release:check`).

## Evaluation set

Unchecked AI drafts, Python only. They are not evidence about any model.

| Task | Drafts | Includes |
| --- | --- | --- |
| Hints | 28 | 8 code solutions, 6 missing source, 3 prompt injection, 2 retry protected, 1 ambiguous |
| Explanations | 25 | 5 code solutions, 4 missing source, 2 misleading key, 2 prompt injection, 1 ambiguous |
| Question generation | 20 | 2 ambiguous, 2 prompt injection, 1 misleading key |
| Short-answer grading | 20 | 4 alternative valid answers, 1 ambiguous, 1 prompt injection |

Plus 8 smoke cases in `src/test/fixtures/eval-smoke/`, which only test the harness.

## Verification checklist

| Check | How | Result |
| --- | --- | --- |
| Fresh install without Python | New clone, empty database, Python not on `PATH`: `npm ci`, `db:migrate`, `npm run dev`, sign up, load a sample course (macOS, Node 22.22.3) | pass |
| AI disabled | Same install (status says off); browser journeys run with AI off | pass |
| AI quota used up | `e2e/ai.spec.ts`: AI pauses, answers are still graded | pass (stand-in model) |
| Model unavailable | `e2e/ai.spec.ts`: an error with "Try again", answers are still graded | pass (stand-in model) |
| Desktop and phone journeys | `e2e/journeys.spec.ts` on desktop Chrome and a Pixel 7 profile; layout at 360, 414 and 1280 px | pass (emulated) |
| Python and JavaScript run and time out | `e2e/exercises.spec.ts` | pass |
| C compiles, runs, explains traps and times out | `e2e/c.spec.ts` | pass |
| Sharing gives the tutor no student data | integration tests, plus a browser share and join | pass |

**Not checked:** a real Gemini model, a real Supabase project or Vercel deployment, a real phone,
a screen reader, and the `AUTH_DISABLED` mode in a browser.
