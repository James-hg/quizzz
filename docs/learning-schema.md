# Learning schema (Phase B)

The tables that record how much help a student used, when to review a question again, and how
well they know a concept. This page says what each one is for and which ticket fills it.
Only the schema exists so far; the services come later.

## Help and assistance

A correct answer with a hint is still correct, but it is different evidence from an unaided
one. Two places record that.

- **`attempts.assistance_level`**: the strongest help used before an answer, in this order:
  `none`, `conceptual_hint`, `next_step_hint`, `partial_example`, `full_explanation`,
  `solution_revealed`. It is set when the attempt is stored and cannot change (attempts are
  never updated). Existing attempts read `none`. The enum's declaration order is the strength
  order, so `max(assistance_level)` is the strongest.
- **`help_events`**: one row per help request, written **before** the answer exists. Because of
  that it belongs to a *turn*, `(session_id, question_id, pass)`, not to an attempt. `pass` is 1
  for the first try and 2 for the retry (requeue mode), so a question can have help recorded for
  both tries. A turn corresponds to exactly one attempt (unique on session, question, pass), and
  when the answer is submitted `attempt_id` is filled in once. A database trigger keeps every
  other column fixed and refuses a link to an attempt of another user, session, question, or
  turn. Generated text is stored as shown (`content_text`); a reusable hint is referenced by
  `approved_hint_id`. At least one is required. To list the help behind an attempt, join
  `help_events.attempt_id`.
  `source_segment_ids` is a `uuid[]`: Postgres cannot enforce foreign keys on arrays, so ids may
  dangle if a document is deleted; readers should ignore ids that no longer resolve.
- **`answer_explanations`**: "Why was I wrong?" about one stored attempt, one row per
  `(attempt_id, disclosure)`. `verdict` is written while a retry is pending and gives nothing
  away; `full` once the answer is shown. `content` is null only while the model call is running:
  the row is inserted first to claim the work, so two requests make one call, and is deleted if
  the call fails. `helpful` is the student's answer to "Did this help?". A `verdict` explanation
  is also recorded in `help_events` for the retry.
- **`approved_hints`**: reusable hint text per question revision and level, for when the AI is
  off or failing. Unique per `(revision, level)`; level is a real hint level (not `none`, not
  `solution_revealed`). They are content, so they are deleted with their revision. A question
  that has help events counts as having study history and is excluded rather than deleted.

`question_revisions.answer_notes` (nullable JSON) holds the author's notes about wrong answers:
`choices` (option id to note) or `answers` (`answer`, `note`, and for fill-in questions `blank`).
It is kept apart from `answer_key` so that changing a note does not set earlier answers aside as
outdated. See "Notes about wrong answers" in `api.md`.

## Review scheduling

- **`scheduler_policies`**: versioned parameters, validated by `schedulerPolicyConfigSchema`
  (`src/lib/schemas/scheduler.ts`). Version `v1` is seeded by migration `0010`: one in-session
  retry, reviews after 1, 3, 7 and 14 days, a correct answer that used help does not advance the
  schedule, and a lapse steps back one interval. These are product parameters, not scientific
  claims. Never edit a version that review states use; add a new version
  (`addSchedulerPolicy`). `study_sessions.policy_version` and `review_states.policy_version`
  reference it.
- **`review_states`**: one row per `(user, question)`: `state` (`new`, `learning`, `reviewing`,
  `suspended`), `step_index`, `next_due_at` (timestamptz), `last_independent_success_at`,
  `delayed_success_count`, `distinct_success_days`, `lapses`, the policy version, `last_reason`
  (why the schedule is what it is, in plain words) and `last_attempt_id`. Filled by the scheduler
  (B2); the planner (B3) reads it. See [review-scheduler.md](review-scheduler.md).

## Concepts

- **`concepts`**: a topic in a course: `name`, `description`, `method_tags`,
  `origin` (`manual` or `ai_proposed`) and `approved`. An unapproved topic is an AI suggestion.
  The database refuses an exact repeat of a name in a course. Names that differ only in capitals
  or spacing are refused by the service, under a lock per course, because older courses may
  already hold them.
- **`concept_contrasts`**: two topics students mix up (`concept_a_id < concept_b_id`, stored
  once) with a required `distinguishing_clue`; also has `origin` and `approved`.
- **`question_concepts`**: a question's topics, `role` primary or secondary, `origin`, `approved`.
  Only approved links to approved topics count.
- **`concept_evidence`**: per `(user, concept)`: `independent_correct`, `assisted_correct`,
  `new_problem_checks`, `last_at`. Independent and assisted outcomes are kept apart on purpose.

## Worked solutions

- **`worked_solutions`**: per question revision: `method_label`, `version`, `status`
  (`unreviewed`, `human_reviewed`, `superseded`), `origin`. Several per question for other methods.
- **`solution_steps`**: `ordinal`, `instruction`, `code`, `explanation`, `alternatives`,
  `depends_on` (earlier ordinals), `source_segment_ids`.

## Guided activities

- **`guided_activities`**: one worked or faded example per row: the question, the solution
  followed, `level`, the steps completed (shown, answered, or revealed), `misses`, `status`.
- **`step_attempts`**: each answer to a blank step, idempotent per user. Never changed.

Fading is its own activity, not a planned session: a session item is exactly one scored answer,
and these steps are never scored. Its follow-up is an ordinary session.

## Variant templates

- **`variant_templates`**: at most one per question: the owner's `spec` (prompt, parameters,
  answer rule, wrong-answer rules).
- **`generated_variants`**: each instance: parent question, new question, the values used (unique
  per parent) and its validation status. The new question's revision has origin
  `template_variant`.

## Lessons

- **`topic_lessons`**: one "Learn a topic" run: topic, completion, and when the later check is due
  and was started.
- **`lesson_predictions`**: each prequestion: the pinned revision, the passages that address it,
  what the student answered (`predicted`, `unsure`, `skipped`) and when it was resolved.

Predictions are deliberately not attempts, so nothing that reads attempts can count them.

## Reports and overrides

- **`content_reports`**: who reported which question revision, why, and how it was resolved.
- **`grading_overrides`**: at most one per attempt: the outcome that counts now and the reason.

## Who fills these

| Table | Written by |
| --- | --- |
| `attempts.assistance_level`, `help_events`, `approved_hints` | Tutor service (B5) and hint cache |
| `answer_explanations` | "Why was I wrong?" (`src/server/tutor/explain.ts`) |
| `review_states`, `scheduler_policies` | Review scheduler (B2), session planner (B3) |
| `concepts`, `concept_contrasts`, `question_concepts` | Topic editing and suggestions (C15) |
| `concept_evidence` | Answer submission (C15), same transaction as the attempt; read by the progress page (E1) |
