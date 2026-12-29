# Sample courses

A sample course is a ready-made course a student can copy into their account to
explore the app ("Explore a sample course"). There is **one per language**: `python`, `java`,
`c`, `cpp`, `javascript`.

**Only the project owner marks content as checked.** An AI agent may add drafts, but never adds
`provenance` to them, never changes an item that already has it, and never calls a draft checked.
A draft loads as *needs review* and stays out of practice until it is approved. If this folder has
no language folders, the app simply shows no samples.

## Adding a sample

1. Copy `_template/course.yaml` to `<language>/course.yaml` (the folder name must be the
   language).
2. Replace everything, following the comments in the template.
3. Run the validator until it is clean:

   ```sh
   npm run samples:validate
   ```

   Problems are reported as `file:line  path: message`, for example:

   ```text
   fixtures/sample-courses/python/course.yaml:27  questions[0].correctOptionId: unknown field "correctOptionId" for a mcq_single question (did you mean "correctOptionIds"?)
   ```

4. Try it end to end (needs a signed-up user and the database running):

   ```sh
   npm run samples:load -- python --email you@example.com
   ```

CI runs `npm run samples:validate` on every pull request, so a broken sample cannot merge.

## Format at a glance

| Key | Meaning |
| --- | --- |
| `format` | Always `1` |
| `course` | `title`, `subject`, `language` |
| `sections` | Optional source material: `id`, `title`, `text` (blank line = new paragraph) |
| `questions` | The same fields as the question editor, plus `id`, optional `sections` (refs) and `provenance` |
| `provenance` | `checkedBy` and `checkedAt` (`YYYY-MM-DD`). Marks an item as checked |

Question types: `mcq_single`, `mcq_multi` (`options` + `correctOptionIds`), `short_answer`,
`output_prediction` (`accepted`), `fill_blank` (`blanks`), `parsons` (`lines`, `distractors`,
`alternatives`), `bug_fix` (`codeSnippet`, `bugLines`, `fixes`) and `write_code` (`solution`,
`tests`, `referenceCheck`). Unknown fields are errors.

### Notes about wrong answers

Optional words from a person about why students get a question wrong. A student sees a note only
after giving that answer, above the explanation.

- **Multiple choice**: `choiceNotes`, a note per wrong option id: `{ a: "A stack is last-in…" }`.
- **`short_answer`, `output_prediction`**: `wrongAnswers`, a list of `answer` and `note`. An answer
  matches the way grading compares it.
- **`fill_blank`**: `wrongBlankAnswers`, a list of `blank` (counting from 0), `answer` and `note`.

A note on an option that is correct or does not exist, or on a missing blank, is an error. While a
retry is still to come, a note that states the answer is kept back until the retry is done, so
prefer to say why the wrong answer is wrong. Name a choice by its text, not by a letter.

### Exercises

- **`parsons`** (reorder the lines): give every line a short id that says nothing about its place.
  List in `alternatives` every other order that is just as right, and do not use two lines that
  read the same: the grader tells lines apart by id.
- **`bug_fix`**: list in `fixes` each whole program that should count as fixed. Use
  `ignoreIndentation: true` for languages where indentation does not change the meaning.
- **`write_code`** (Python, JavaScript, C): `referenceCheck` records that the solution passed every
  test in the app's runner. Never type it in: save the exercise in the question editor, which runs
  the solution, and copy what was saved.

Run the programs before adding or checking an exercise, buggy and fixed versions alike.

## What loading does

- Creates a normal course the student owns (they can edit or delete it), with a question set
  whose origin is `sample`, the sections as source segments, and links from each question to the
  sections it cites. The fixture file is kept privately as the source document.
- A question **with** `provenance` is loaded as *human reviewed*. A question **without** it is
  loaded as *needs review* and is not used in practice until the student approves it.
- Loading the same sample twice for one user does not make a second copy: the existing one is
  returned, untouched (edits are never overwritten, and later fixture changes do not alter
  existing copies). Delete the copy to get a fresh one.
