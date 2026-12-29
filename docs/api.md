# API reference

All routes are Next.js Route Handlers on the Node.js runtime. Everything except sign-up, sign-in and `GET /api/health` needs a session cookie, and another user's resource always returns `404`. Errors look like `{ "error": { "code", "message", "details?" } }`.

The curl examples assume a cookie file from signing up (see **Auth**) and the dev server on `localhost:3000`.

**Text.** A NUL character or half of a surrogate pair cannot be stored, and can arrive in text pasted from a PDF. Both are removed from every string and object key that is sent (also in file names, imported files and model output) before anything is validated; every other character is kept. Password fields are never changed.

## Auth

Better Auth (email + password, database sessions, HTTP-only cookies) is mounted at `/api/auth/*`. No email verification is required locally. Passwords are never trimmed; only length (8-128) is validated.

`name` and `displayName` are trimmed and must be 1 to 80 characters on `sign-up`, `update-user` and `PATCH /api/me` (`displayName: null` clears it on `update-user`). `image` is not supported and only `null` is accepted. The auth routes answer `400` with `code: "INVALID_PROFILE"`. An account whose name was saved before this limit keeps working.

```sh
# sign up (cookie saved to /tmp/quizzz-jar), read the session, update the profile
curl -c /tmp/quizzz-jar -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' \
  -d '{"email":"a@b.co","password":"correct horse","name":"A"}' localhost:3000/api/auth/sign-up/email
curl -b /tmp/quizzz-jar localhost:3000/api/me
curl -b /tmp/quizzz-jar -X PATCH -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' \
  -d '{"timezone":"America/Vancouver"}' localhost:3000/api/me
```

Other endpoints: `/api/auth/sign-in/email`, `/api/auth/sign-out`, `/api/auth/get-session`, `/api/auth/change-password` (requires the current password).

## Content API

All routes need a session cookie and return `404` for other users' ids. Errors look like `{ "error": { "code", "message" } }`.

| Route | Methods |
| --- | --- |
| `/api/courses` | `GET`, `POST` |
| `/api/courses/:courseId` | `GET`, `PATCH`, `DELETE` |
| `/api/courses/:courseId/question-sets` | `GET`, `POST` |
| `/api/question-sets/:setId` | `GET`, `PATCH` (rename), `DELETE` |
| `/api/question-sets/:setId/questions` | `GET`, `POST` |
| `/api/question-sets/:setId/questions/order` | `PUT` `{ questionIds }` |
| `/api/questions/:questionId` | `GET`, `PATCH` (creates a new revision), `DELETE` |
| `/api/questions/:questionId/revisions` | `GET` |
| `/api/questions/:questionId/exclude`, `/restore`, `/shuffle-options` | `POST` |

**Review state.** A question you write or edit yourself (origin `original`) with an answer is `human_reviewed` straight away, so it can be practised; `approve` is ignored for it. `evidence_status = unresolved` now means only that the answer is missing (`answerKey.kind = "unresolved"`), and such a question is never practised or graded (restoring it returns `409 unresolved_answer`). Questions that did not come from you (AI-proposed, AI-variant, sample) stay `generated_unreviewed` / `needs_review` / `rejected` when edited without `{"approve": true}`, and become `human_reviewed` once you approve them. Approving from the editor (`PATCH /api/questions/:id` with `{"approve": true}`) is the same decision as the review queue's approve: the required content checks run on the server (`409 checks_failed` with `error.details.failed` when one fails), an answer that differs from the imported one needs `keyConflictReason` (`409 key_conflict_reason_required` otherwise), and the decision is recorded. Edits sent together with the approval are saved first and approved only if the checks pass; if they don't, nothing from that save is kept. Rejected content can be edited and approved again from the editor, behind the same checks. A checked sample question edited without approval goes back to `needs_review`. `POST /api/questions/:id/restore` returns `409 needs_review` for any of those states until they are approved. Migration `0006` relabelled existing owner questions that had been saved as `unresolved` despite having an answer.

**Question images.** A question can show one picture (PNG, JPEG or WebP; SVG, GIF and anything else is refused with `415 unsupported_image`; larger than `MAX_IMAGE_BYTES`, 2 MB by default, is `413 image_too_large`). The type is read from the file's bytes, not its name.

```sh
# 1. upload (stages the image; nothing shows it yet)
curl -b jar -F file=@cat.png localhost:3000/api/question-sets/<setId>/images      # -> { "image": { "id", "url", ... } }
# 2. attach it, with a description (required), when creating or editing a question
curl -b jar -H 'Content-Type: application/json' -d '{"type":"mcq_single","prompt":"What is shown?","options":[{"id":"a","text":"A cat"},{"id":"b","text":"A dog"}],"correctOptionIds":["a"],"image":{"imageId":"<id>","alt":"A cat on a sofa"}}' localhost:3000/api/question-sets/<setId>/questions
```

`PATCH /api/questions/:id` keeps the image when `image` is left out, replaces it (or just its description) with `{ "imageId", "alt" }`, and removes it with `"image": null`. Every edit, shuffle or review change carries the image forward, and older revisions keep showing what they showed. Owner views and the play view include `image: { id, url, alt } | null`. `GET /api/images/:imageId` is the only way to read an image: it needs a session that owns it (others get `404`, the same as a missing image), and responds with `nosniff`, a sandboxing CSP and `Cache-Control: private, no-cache`. `DELETE /api/images/:imageId` discards one of your own images that nothing uses (`409 image_in_use` otherwise); the editor calls it when a question fails to save after its picture was uploaded. A user can hold up to 50 uploaded-but-unattached images; at the limit, uploads you abandoned more than an hour ago are released automatically, and only if they are all recent is the upload refused (`409 too_many_staged_images`). A picture an import draft is waiting to publish is not counted and is never purged. Deleting a never-attempted question or set deletes the images only it showed; `purgeOrphanImages` (not scheduled yet) removes old unattached ones.

**Question order.** Every path that adds questions to a set (writing one, publishing an import, generating, saving proposals or variants, accepting a rewrite as a new question) puts them after the last one, one request at a time per set. Sets saved before this could repeat a position: ties are listed by creation time, then id, and `PUT .../questions/order` renumbers the whole set.

**Images in DOCX imports.** A picture next to a question (PNG, JPEG or WebP, within the size limit) is stored with the draft item as `payload.image`, with the description from Word if the author wrote one (cut to 300 characters if longer). A picture used by several questions is stored once and each question gets its own reference. The "image not imported" warning stays only for pictures that could not be kept (other formats, too large, linked) and for extra pictures beyond the first. An item whose image has no description cannot be accepted (`400 image_alt_required`); describe it with `PATCH .../items/:itemId` `{ "edit": { "image": { "imageId", "alt" } } }`, or drop it with `{ "edit": { "image": null } }` (a dropped image is deleted when nothing else needs it). Publishing links the image to the new question.

**Editing a question.** `PATCH /api/questions/:id` (and `patch` in `POST /api/question-revisions/:id/edit`) takes any subset of the content fields of the question's type, the same ones used to create it, plus `type` (to change it; the other fields then belong to the new type), `approve` and `image`. Fields left out keep their current value, and the merged question is validated as a whole. A field that does not belong to the type, or an unknown one, is `400 validation_error` and nothing is saved. A write-code question's `referenceCheck` stays only while `solution`, `tests` and `language` are unchanged: after a change, send a new one from a new run (sending the previous one back does not count).

**Exam dates.** `examDate` on a course is `YYYY-MM-DD` or `null`, and must be a day that exists: `2028-02-29` is accepted, `2027-02-29` is `400 validation_error`.

Editing never rewrites history: `PATCH` appends revision N+1, and attempts keep pointing at the revision they answered. Courses, sets and questions with attempts cannot be deleted (`409 has_history`); exclude a question instead. These owner endpoints include answer keys; the play endpoints (A9) will not.

```sh
curl -b /tmp/quizzz-jar -H 'Content-Type: application/json' -d '{"title":"CS 101","subject":"Intro","language":"python"}' localhost:3000/api/courses
curl -b /tmp/quizzz-jar -H 'Content-Type: application/json' -d '{"title":"Week 1"}' localhost:3000/api/courses/<courseId>/question-sets
curl -b /tmp/quizzz-jar -H 'Content-Type: application/json' -d '{"type":"mcq_single","prompt":"2+2?","options":[{"id":"a","text":"3"},{"id":"b","text":"4"}],"correctOptionIds":["b"]}' localhost:3000/api/question-sets/<setId>/questions
curl -b /tmp/quizzz-jar -X PATCH -H 'Content-Type: application/json' -d '{"prompt":"What is 2+2?"}' localhost:3000/api/questions/<questionId>
curl -b /tmp/quizzz-jar localhost:3000/api/questions/<questionId>/revisions
```

## Uploads and extraction

Uploaded documents are untrusted data. `src/server/extract/` validates size and magic bytes (not just the extension), inspects ZIP containers without inflating them (entry count, declared and actual expanded size, path traversal), and runs extractors under a timeout. Extractors register with `registerExtractor` (Word, plain text, Markdown and source files today). Original files are kept by `src/server/storage/` under `STORAGE_DIR` (default `./storage`) with random keys, outside the web root and never served over HTTP. `MAX_UPLOAD_BYTES` raises or lowers the size cap.

## DOCX import (extraction layer)

`registerDefaultExtractors()` (`src/server/extract/defaults.ts`) registers the DOCX extractor; `runExtraction()` validates the upload (size, magic bytes, ZIP limits) and runs it under a timeout. The import API that uses it arrives in A8.

- `src/server/extract/docx.ts` reads the OOXML directly (text, run-level bold including style-inherited bold, list levels, headings, images). It never fetches linked images, never runs macros, and rejects XML with a DTD or entities.
- `src/server/import/mcq-detect.ts` turns blocks into a draft of multiple-choice questions, for every format with a detector. See "How a quiz marks its answers" below.
- Fixtures live in `fixtures/docx/` and are generated by `npm run fixtures:docx` (original content, no copyrighted material).

```sh
npx vitest run src/server/extract src/server/import

### How a quiz marks its answers

Choices are Word or Markdown list items, or lines starting `A)`, `A.`, `(A)` or `a)`. A typed `A.` counts only when a choice with another letter follows it, so a sentence that starts with "A." stays text. Code blocks are never read as questions, choices or answers. The answer is marked in one of these ways:

- the right choice fully in **bold** (two or more bold choices are proposed as multiple answer, to confirm);
- a line after the choices: `Answer: B`, `Ans: B` or `Correct answer: B, D`. The choice may be repeated (`Answer: B) 0`, `B. 0` or `(B) 0`) if it is that choice's text, ignoring case and extra spaces. Without a colon (`Ans. B`, `Answer B`, `Answer - B`) the line must start with a capital and hold nothing but letters, so sentences stay text;
- a list at the end of the document: `Answers: 1. B 2. D`, or an "Answers" line followed by one `1. B` per line. Questions are matched by their typed number. Where the numbers were Word or Markdown list numbering, the list is used only if it counts 1 to n for exactly n questions.

`Explanation: ...` after the answer becomes the question's explanation. Nothing is guessed: if the marks disagree (bold against the answer line, two answer lines, a partly bold choice), the letter names no choice or two choices, or the line cannot be read, no answer is set and the review screen says why (`answer_line_problem`, `answer_list_problem`, `no_listed_answer`). Answer and explanation lines are not part of the question's source passages.

## Text, Markdown and source-code import

- **Plain text** (`.txt`, `src/server/extract/text.ts`): paragraphs (split at blank lines) and `-`/`*`/`1.` list items, each anchored to its 1-based line range. Plain text cannot mark a right answer, so it is imported as material only, and the import says so (`no_question_detector`, pointing to Markdown).
- **Markdown** (`.md`): headings, paragraphs, list items (nesting gives the list level), tables and code blocks (fenced, with the fence's language label, or indented four spaces). Each block is anchored to its line range and the headings above it, so a citation reads `lines 5–8, under "Lists"`. Inline `**bold**`, `*italic*` and `` `code` `` become plain text with styled runs; links keep their address in brackets; images become `[image: alt]`. **Raw HTML is never markup**: it stays literal text, and every passage is rendered as escaped text (`PassageText`), never as HTML or Markdown. Questions are detected with the same multiple-choice detector as Word: numbered questions with their choices, and the answer marked as described above. Quiz lines written one under another, with no blank line, are kept apart.
- **Source files** (`.py .java .c .h .cpp .js`, `src/server/extract/code.ts`): **the code is never run, compiled or imported**, only split into `code` segments. Each top-level function or class becomes one piece, with the comments or decorators directly above it. Runs of top-level statements (imports, includes, constants) are grouped. A piece over 80 lines is split at the next level in (a class's methods), or else into 60-line chunks. Splitting follows indentation (Python) or braces outside strings and comments (the others). It is a reading aid, not a parser, and every line of code ends up in a piece. Code files are material only: they produce no questions.
- Segment anchors may carry `line` and `endLine` (1-based) besides `page`, `slide`, `paragraphIndex` and `headingPath`. Segments have the kind `code` for code blocks (migration `0023`). A file is limited to 20,000 blocks (a warning says when more were left out). The upload size limit, encoding check and timeout apply as for every format. A binary file under a text or code name is refused (`415`).
- **Encoding.** Text and code files are read as UTF-8, or as UTF-16 when they start with a byte order mark. Other text (Latin-1, for example) is `415 not_utf8`, with a message to save it as UTF-8; the encoding is never guessed. UTF-32, and UTF-16 without a mark, look binary and are `415 unsupported_format`.

## PDF import

Text PDFs (`.pdf`, `src/server/extract/pdf.ts`) are read with `pdfjs-dist` (Apache-2.0) in the Node runtime. Nothing in the file is run and nothing is fetched. A file over `IMPORT_SYNC_MAX_BYTES` is read by a content job (see below).

- **Blocks** are paragraphs, list items and numbered questions. A new `1.` / `a)` marker, a blank gap, or a size change starts a block; wrapped lines are joined. A much larger short line is a heading. Every block is anchored to its page (`page 3`), so citations are the PDF's own page numbers.
- **Bold** comes from the font's own name (`Arial-BoldMT`). It is a hint: a font that is bold without saying so is missed. It lets a quiz mark the right option in bold; answer lines and lists work as in Word and Markdown.
- **Warnings** (never silent): `no_text_page` (a scan or picture of text; OCR is not supported), `no_text_found` (no page had text), `multi_column` (the left column was read first; check the order), `table_layout` (cells are joined in a row), `image_dependency` (a picture on the page was not imported), `page_limit` (only the first 300 pages are read), `block_limit` (20,000 blocks).
- A password-protected or damaged PDF is refused with `422 corrupt`. Pictures are not imported from PDFs yet.
- Fixtures: `npm run fixtures:pdf` writes small original PDFs to `fixtures/pdf/`.

## PowerPoint import

PowerPoint decks (`.pptx`, `src/server/extract/pptx.ts`) are read from the file's own XML. Nothing is run and nothing is fetched; linked pictures are never downloaded.

- **Order and numbers** come from the deck's slide list, not the file names, so a reordered deck imports in the order shown. A citation reads `slide 3`. Hidden slides are kept.
- **Text:** titles are headings; text in body placeholders and bulleted paragraphs are list items; other text is paragraphs; a table is one block with a line per row (cells joined by ` | `). Indent depth is not kept: questions are found by their `1.` / `a)` prefixes and **bold** (bold set only by the slide master is not seen), with the same detector as Word, Markdown and PDF.
- **Speaker notes** are separate blocks after their slide, the first starting `Speaker notes:`. They never become part of a question's options.
- **Pictures** are kept with the question on their slide when they can be (same checks as Word images); otherwise the slide gets an `image_dependency` warning. Charts, SmartArt, shape positions and animations are not read, and no visual fidelity is implied.
- Warnings: `image_dependency`, `external_image`, `no_text_found`, `slide_limit` (500 slides), `block_limit` (20,000 blocks). A ZIP without a slide list is refused with `422 corrupt`.
- Fixtures: `npm run fixtures:pptx` writes small original decks to `fixtures/pptx/`, including one whose slides are reordered.

## Import API

Upload a document, review the detected questions, then publish them into a question set. All routes need a session cookie and return `404` for other users' resources.

The upload form takes an optional `kind` field: `both` (the default: draft questions and keep the passages) or `material` (study material only: the passages are kept to cite and study from, no questions are drafted, and the draft says so with a `material_only` warning). Any other value is `400`. Items list their source passages with a `location` (`page 3`, `slide 2`, `lines 5–8, under "Lists"`).

`POST /api/imports/:id/retry` reads a **failed or cancelled** import again from its stored file, as a new content job (`202`, the draft is `processing` again). It keeps the original `kind`. `409` if the import is not failed (including a second click), `404` for other users' imports.

Files up to `IMPORT_SYNC_MAX_BYTES` (default 2 MB) are read during the upload, which answers `201` with the finished draft. A larger file answers **`202`**: the draft has `status: "processing"`, no items yet, and a `job` (see "Content jobs") that reads the file in steps. Once the job succeeds, the draft is `extracted` with its items. If the job fails or is cancelled, the draft is `failed` with `errorMessage`.

## Content jobs

Long content work runs as a `content_jobs` row, in short resumable steps (`src/server/jobs/runner.ts`). Each step is claimed under a lease with `FOR UPDATE SKIP LOCKED`, runs within it, and saves a resume point (`cursor`). A step's result is saved only while its lease token is still the job's, so a worker whose lease ran out, or whose job was cancelled, cannot overwrite newer progress. The final write of an import locks the job row in the same transaction, so a cancel can never interleave with it. Only the user who started a job can see or touch it; anyone else gets `404`.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/jobs/:id` | `{ job }` |
| POST | `/api/jobs/:id/advance` | Runs one step in this request (the hosted profile has no worker). `{ job, advanced }`. `advanced: false` means nothing ran: a worker holds the job, it waits for a retry (`retryAt`), or it has finished |
| POST | `/api/jobs/:id/cancel` | `{ job }` with `status: "cancelled"`. `409 job_finished` if it already stopped |

### Questions from material (`generate_questions` jobs)

`POST /api/ai/generate-from-material` with `{ sourceDocumentId, count (1–20, default 5) }` drafts practice questions from one imported document, as a content job. It needs sign-in, AI on, and the user's acceptance of the current AI notice (checked again at every step, so a job stops if either changes). Answers `202 { job, questionSetId }`; follow the job with `/api/jobs/:id` and `/advance` (or `npm run worker`). `409 not_enough_material` when the document has no usable passages (nothing is started, no model call is made); `404` for a document that is not yours.

- The document's passages are split into up to 12 groups in reading order (a passage is never cut). Each step makes **one** model call (route `generate_from_material`, with every B7 cap) for one group, so a job has a cost ceiling.
- The model sees passages labelled `S1…`, inside DATA markers, with a system instruction to treat them as data. It returns multiple-choice questions, each citing labels and quoting words from them. A question is **discarded** (never saved) if it cites a label it was not given, quotes words that are not in a cited passage, flags its own doubt (`issue`), repeats a question, or fails a required content check. Only passages that really contain the quote are linked.
- Saved questions go into a new question set, **excluded**, `ai_proposed`, `generated_unreviewed`, with source links and a stored check run. They cannot be played until approved in the review queue (`/courses/:id/review`).
- If nothing is saved, the job fails with "not enough material" and the empty set is removed. Cancelling also removes an empty set.
- Gaps: only multiple-choice questions are drafted. Concept tags come with WP-C15. Code exercises (write-code, Parsons, bug-fix) are not drafted yet; a generated write-code exercise will need its reference solution to pass in the browser runner before it can be approved.

`job` = `{ id, type, status: queued|running|succeeded|failed|cancelled, progress (0–100), stepLabel, error, retryAt, createdAt, finishedAt }`.
- `error` is set when the job failed, or while it waits to retry. Unexpected errors are shown as a generic message, and the details are only logged.
- The cursor (which holds the extracted text) is never sent, and it is cleared once the job finishes.
- Retries: up to `max_attempts` (3) failed tries per step, with backoff of 5 s × 4ⁿ (capped at 10 min). A successful step resets the count. An unreadable file fails at once.
- Types: `import_extract` today. AI work moving onto jobs (WP-C14 onward) must run each model call inside `withAiOperation` and check the starting user's consent when the step runs, never holding a concurrency lease between steps.

| Route | Purpose |
| --- | --- |
| `GET /api/import/formats` | Supported formats and the upload size limit |
| `POST /api/courses/:courseId/imports` | Multipart upload (`file` field) -> draft with items, warnings, source excerpts |
| `GET /api/imports/:importId` | Read a draft (also shows failed imports and their error) |
| `PATCH /api/imports/:importId/items/:itemId` | `{ decision: "accepted"\|"excluded"\|"pending", edit: {...} }` |
| `POST /api/imports/:importId/publish` | `{ title }` (new set) or `{ questionSetId }`; safe to retry |

**Question numbers.** Numbers typed into a prompt (`1.`, `1)`, `(1)`, `Question 3:`, `Q3.`) are removed at import, and the wording as written is kept in the item's `payload.originalPrompt` so it can be put back. Only clear numbering is touched: `2 + 2 = ?`, `5 - 3 = ?`, `3 apples cost 6. ...`, `1.2 mg ...` and four-digit years are left alone, and Word's automatic numbering is not part of the text at all. The review page's "Remove question number" toggle uses `PATCH .../items/:itemId` with `{ "edit": { "prompt": "...", "originalPrompt": "..." | null } }` and the item's current `decision`, so toggling never accepts or excludes an item. Editing the prompt yourself should send `originalPrompt: null`. Publishing stores `payload.prompt` exactly as shown and ignores `originalPrompt`.

Questions with no marked answer are never guessed. They publish with an `unresolved` answer key, `evidence_status=unresolved` and `status=excluded`, so they cannot be played or scheduled until the owner sets an answer (`PATCH /api/questions/:id` with `correctOptionIds`, then `POST /api/questions/:id/restore`). Unsupported types return `415` with `error.details.supportedFormats`.

```sh
curl -b /tmp/quizzz-jar localhost:3000/api/import/formats
curl -b /tmp/quizzz-jar -F file=@fixtures/docx/<fixture>.docx localhost:3000/api/courses/<courseId>/imports
curl -b /tmp/quizzz-jar localhost:3000/api/imports/<importId>
curl -b /tmp/quizzz-jar -X PATCH -H 'Content-Type: application/json' -d '{"decision":"accepted"}' localhost:3000/api/imports/<importId>/items/<itemId>
curl -b /tmp/quizzz-jar -X POST -H 'Content-Type: application/json' -d '{"title":"Week 1"}' localhost:3000/api/imports/<importId>/publish
```

## Play API (quiz sessions)

The server grades; answer keys, explanations and correctness never reach the browser before submission.

| Route | Purpose |
| --- | --- |
| `POST /api/sessions` `{ questionSetId, mode: "quiz", revealMode? }` | Resume the live session for the set (200) or create one (201). Excluded questions and questions that need review (sample, AI-proposed) are skipped. When nothing can be practised: `409 no_playable_questions` with `error.details` `{ total, playable, needsReview, noAnswer, excluded }`, so a client can say why. |
| `GET /api/sessions/:id` | State, elapsed time, progress, the current question (no key or explanation), and results for answered items. |
| `POST /api/sessions/:id/answers` `{ questionId, response, idempotencyKey }` | Grade and store one answer. The same key returns the stored result (`replayed: true`) with no second attempt. 409 when the session is completed or paused. |
| `PATCH /api/sessions/:id` `{ action: "pause" \| "resume" }` | Elapsed time only counts while active. |
| `POST /api/sessions/:id/complete` | End the session (also with unanswered items); returns a summary. |

**Grading typed answers.** Grading is deterministic and done on the server (`src/server/grading`, one grader per type from the exercise-type registry).

- Short answers ignore case (unless the question is case sensitive), extra spaces, and a full stop, `!` or `?` after a word ("Immutable." is `immutable`). After a digit the full stop counts, because `3.` and `3` are different values in code.
- `nearMiss: true` (short answer and fill-in, off by default) grades a close answer as `uncertain` instead of wrong: the same answer in quotes or backticks, `len()` for `len`, a short phrase naming the answer ("the len function"), or one typo in an answer of five or more letters. Case still follows the question, and long answers are never "close". `uncertain` never counts against the student and never changes their review schedule.
- Predict the output ignores trailing spaces and trailing blank lines. `exactWhitespace: true` makes them count, apart from one final newline.
- Fill-in questions may mark blanks with `___` in the prompt or the code. When they do, the number of markers must equal the number of blanks. Play numbers them `[1]`, `[2]`, … in the order prompt then code, to match the "Blank 1", "Blank 2" inputs.
- An equivalent expression (`len(items) - 1` for `-1`) is not detected: add it as another accepted answer.

The session view includes `language` (the course language) so code is shown with syntax highlighting.

**Choice order.** Multiple-choice options are sent in an order of their own for each session item (`src/lib/exercise-types/choice-order.ts`), so a repeated question cannot be answered by place. The same item keeps its order after a reload, a pause and in the results review; a retry and a new session get a new one. Grading is by option id. The tutor is given the order the student sees. The editor, review queue and import review keep the written order, and so does play when shuffling would break what the question says: true/false and yes/no; a choice about the others ("All of the above", "Both A and B", "A and C"); or a prompt, choice or explanation that names a choice by letter or place ("Answer: B", "the second option").

**Parsons problems** (`type: "parsons"`). Content: `lines` (the solution in order, each `{ id, text, indent }`), optional `distractors` (`{ id, text }`), `indentMatters` (default true) and `alternatives` (other valid orders, `{ lineIds, indents? }`). Line ids are chosen by the editor at random and must not follow the position. The stored `exercise` lists every line sorted by id, and the answer key holds the order and indents. Before answering, play gets `parsons: { lines, indentMatters }` with the lines shuffled per session item (the same on reload, never a valid order), and nothing marks a distractor. Answer with `{ kind: "order", lineIds, indents }`. Grading needs the solution order or a listed alternative. When indentation counts, levels must match relative to the first line, so a whole answer shifted right still counts. A distractor makes the answer wrong. The AI rewrite assistant does not support Parsons problems (`422 rewrite_not_supported`).

**Find and fix the bug** (`type: "bug_fix"`). Content: `codeSnippet` (the buggy program, required; play shows it), `bugLines` (1-based line numbers in it), `fixes` (one or more accepted fixed programs), `askForLine` (default true: the student picks the wrong line(s) before fixing) and `ignoreIndentation` (default false; leave it off for Python). The answer key holds the lines, the fixes and the buggy code. Before answering, play gets only `bugFix: { askForLine }`. Answer with `{ kind: "code_fix", selectedLines?, code }`; `selectedLines` is required when `askForLine` is true and must be lines of the code. Grading: wrong or extra picked lines → `incorrect`; the buggy code handed back unchanged → `incorrect`; a fix matching an accepted fix (line endings, trailing spaces, blank lines and repeated inner spaces aside; indentation counts unless ignored) → `correct`; any other change → `uncertain`, so the owner can judge it, never `incorrect`. The AI rewrite assistant does not support these questions. Running the fix against tests in the browser comes with WP-C6/C7 and never changes the server grade.

**Write code** (`type: "write_code"`). Content: `language`, `starterCode`, `solution` (the reference solution), `tests` (1–20, unique ids) and `referenceCheck`. A test is `{ id, name, kind: "io", stdin?, expected }` (run the program with input, compare what it prints) or `{ id, name, kind: "call", functionName, args, expected }` (call a function with JSON arguments, compare the JSON it returns); `compare` is `exact`, `trimmed` (default) or `float`. **The tests are public**: play gets `writeCode: { language, starterCode, tests, runnable }`, which includes each test's expected value. The reference solution is the server-only answer key (`{ kind: "reference" }`) and appears only in the result after the student has answered. Python and JavaScript are runnable; for those, a save is refused unless `referenceCheck: { passedTestIds, runnerVersion }` lists every test id, which the editor sends after running the solution against all tests in the browser runner (see `docs/code-runner.md`). The revision records when and with which runner that happened (`exercise.referenceChecked`); re-saving an unchanged exercise keeps the original time. Java, C and C++ can be saved without a check but are left out of sessions until a runner exists for them (WP-D6).

Answer with `{ kind: "code_run", code, results: [{ testId, passed, got?, problem? }], runnerVersion }`; `results` must name every test exactly once. For the first failed test the browser also sends what the program produced (`got`) or why it did not finish (`problem`: `error` or `timeout`). Both are optional. Long output is never refused: browser and server each cut `got` to 500 characters and set `shortened: true`, and take out characters the database cannot store. Like `passed`, they are only what the student's browser says: they never change the outcome. **The server never runs the code.** All passed → `correct`, anything else → `incorrect`. The attempt is stored with `activity_role = practice` and `checked_by = self`, so it never feeds scored evidence, the review scheduler (no review is scheduled) or independent-correct counts; the result and session results mark it as self-checked and count it apart (`firstPass.selfChecked` / `selfCheckedCorrect`). It is never retried (a student can run code as often as they like), so the reference solution is shown right after submitting, whatever the outcome (in "results at the end" sessions, when the session ends). Write-code exercises are left out of planned review and practice-exam sessions.

### Today's session (course-level)

| Route | Purpose |
| --- | --- |
| `GET /api/today?courseId=` | Recommendation for the course: recommended budget (5, 10 or 20 minutes), what each budget would hold, counts of due, deferred and new questions, and reasons. Metadata only: no question text or answers. `400` without exactly one course id, `404` for a course that is not yours. |
| `POST /api/sessions` `{ courseId, mode: "review" \| "exam", timeBudgetMinutes: 5 \| 10 \| 20 }` | Resume the live session of that kind for the course (200) or plan and create one (201, with `plan: { estimatedSeconds, reasons, limitedBy }`). The reveal mode is fixed by the mode (`review` is `requeue`, `exam` is `end`); a body that sets `revealMode` or `questionSetId` is rejected. `409 no_playable_questions` with course counts when nothing can be practised. |
| `GET /api/sessions/:id/results` | Results of an ended session (`409 session_in_progress` while it is active or paused). |

The answer response includes `sessionEnded`: true when the time budget ran out with that answer. See [planner.md](planner.md) for how questions are chosen. In an exam, hints are refused with `403 help_disabled_in_exam`.

**Reveal modes** (`revealMode`, fixed when the session is created; resuming a session keeps its mode, so a different value sent while one is running is ignored):

| Mode | During the session | After it ends |
| --- | --- | --- |
| `each` (default) | Every answer returns the full result. | Full results. |
| `end` | Answers return only `{ attemptId, pass, response, submittedAt, disclosure: "none" }`: no correctness, correct answer or explanation, in the answer response, a replay of it, or `GET /api/sessions/:id`. | Full results, and each answered item includes the question text for review. |
| `requeue` | A wrong first answer returns the verdict (`disclosure: "verdict"`, no correct answer or explanation) and the question is appended once at the end (`requeued: true`, a new item with `pass: 2`). The retry is a new attempt with its own idempotency key, stored as `practice`, and is shown in full. The first answer's correct answer is revealed once its retry is answered. | Full results. |

Each result carries `pass` (1, or 2 for a retry) and `disclosure` (`full`, `verdict` or `none`). The answer request takes `pass` (default 1; send 2 for a retry), and the server never moves a request to another turn: a request for a turn that is not available (a first try that was already answered, a retry that was not queued or was already used) returns `409 already_answered`. That is what stops a stale browser tab from using up a retry. The complete summary counts first tries at the top level (`answered`, `correct`, ...) and retries under `retry`.
| `GET /api/question-sets/:id/history` | Completed sessions with `answered` / `correct` / `totalItems`, from one aggregate query. |

**What was wrong.** A result whose `disclosure` is `verdict` or `full` also carries `mistake`: `null`, or one typed fact about the student's own answer, worked out without AI (`src/server/feedback/mistake.ts`; the kinds are listed in `src/lib/mistake.ts`). Where several answers are accepted, it compares with the closest one. A right answer has none. An answer that could not be checked has none either, except a bug fix that is not on the author's list (`unlisted_fix`, which does not call it wrong). Long values are cut to 200 characters around the difference. With `disclosure: "none"` there is no `mistake` field at all.

While a retry is pending (`verdict`) a student is told positions, never a correct value or which choice is right, and nothing from which the answer can be worked out. In small exercises that means `null`.

| `kind` | Exercise | Facts in full | While a retry is pending |
| --- | --- | --- | --- |
| `wrong_choice` | one choice | `optionId` (the student's pick) | the same; `null` with two choices |
| `wrong_choices` | several choices | `several`, `wrongOptionIds`, `missed` | `several` only (one choice to change, or more; never how many); `null` with two choices |
| `output_line` | predict output | `line`, `lengthDiffers`, `missing`, `extra`, `expected`, `got` | `line`, `lengthDiffers` |
| `output_length` | predict output | `missing`, `extra` | no counts |
| `capitals_or_spacing` | predict output, short answer | `differs`, `line` for output | output: `output_line` with the line number; short answer: `null` |
| `wrong_blanks` | fill in the blanks | `blanks` (numbers), `total` | the same |
| `extra_line` | reorder lines | `line` | the same |
| `line_order` | reorder lines | `line`, `missing` | `line` only, and not when two or fewer lines are left to order |
| `missing_lines` | reorder lines | `missing` | no count; `null` when only one line is missing |
| `indentation` | reorder lines | `line` | no line number |
| `wrong_line` | find the bug | `lines` (the student's picks), `unchanged` | `lines`; `unchanged_code` when the program is unchanged; `null` when only one other line could hold the bug |
| `unchanged_code` | find the bug | none | the same |
| `unlisted_fix` | find the bug | `lines` | `null` |
| `failing_test` | write code | `name`, `input`, `expected`, `got`, `shortened`, `problem` | `null` (code is never retried) |

The four reorder kinds are `null` while a retry is pending when the solution has only two lines.

A session pins the revision of every question when it starts, so editing a question mid-session does not change what that session shows or how it grades; the edit applies to the next session. Questions removed from the set mid-session appear as `removed` and are skipped.

```sh
# after signing up (see Auth) and creating a course, set, and question (see Content API):
curl -b jar -H 'Content-Type: application/json' -d '{"questionSetId":"<setId>"}' localhost:3000/api/sessions
curl -b jar localhost:3000/api/sessions/<sessionId>
curl -b jar -H 'Content-Type: application/json' \
  -d '{"questionId":"<questionId>","response":{"kind":"options","selectedOptionIds":["b"]},"idempotencyKey":"try-0001"}' \
  localhost:3000/api/sessions/<sessionId>/answers      # run it twice: second reply has "replayed": true
curl -b jar -X PATCH -H 'Content-Type: application/json' -d '{"action":"pause"}' localhost:3000/api/sessions/<sessionId>
curl -b jar -X POST localhost:3000/api/sessions/<sessionId>/complete
curl -b jar localhost:3000/api/question-sets/<setId>/history
```

Response shapes: `{"kind":"options","selectedOptionIds":[...]}`, `{"kind":"text","text":"..."}`, `{"kind":"blanks","values":[...]}`.

### Help while practising (tutor)

`POST /api/sessions/:id/help` `{ questionId, action }`, with `action` one of `small_hint`, `explain_step`, `why_wrong`, `similar_example`, `full_explanation`.

The server decides which turn the help is for (the question the session is on, first try or retry) and the strength it records: `small_hint` is `conceptual_hint`, `explain_step` and `why_wrong` are `next_step_hint`, `similar_example` is `partial_example`, `full_explanation` is `full_explanation`. A body with any other field (a pass, a level) is rejected. The help is stored as an immutable `help_events` row before the student answers; `submitAnswer` links it to the attempt and records the strongest level, so a correct answer with help is scored as assisted. An error never stores an event.

Response: `{ help: { id, questionId, pass, action, level, text, citations: [{ segmentId, href, filename, location }], sourceSupported, uncertainty?, origin: "approved" | "ai_proposed", servedAs: "requested" | "fallback_hint" } }`.

- `origin: "ai_proposed"` is generated text that passed the checks below; it is not reviewed. `approved` was reviewed by a person (an `approved_hints` row with `human_reviewed` status for the pinned revision).
- `servedAs: "fallback_hint"` means a generic reviewed hint was served instead of what was asked (for example when AI is off). A client must not present it as a tailored diagnosis. `why_wrong` is never answered with a hint that is not marked as a fallback.
- Citations are only passages that were supplied to the model for this request, from the student's own course material. `href` is the authenticated passage endpoint (`GET /api/sources/segments/:id`). A citation the model invented, or one from another user, is dropped, and the answer is then not `sourceSupported`. A valid citation shows where the text came from; it does not mean the claim was checked.
- A small hint (and any help during a protected retry) is refused if it states the correct option or an accepted answer. If nothing safe can be served the request fails with `502 ai_invalid_output`.
- **Code exercises** (write code, find the bug, Parsons): the tutor never writes the solution. The model is told so, and every action, including `full_explanation` and `similar_example`, is refused if it reproduces the code the student must produce. That code is the reference solution, an accepted fix, or the Parsons lines in a correct order. The check (`leaksCode` in `src/server/tutor/leak.ts`) compares three-token runs of code, ignoring runs the student can already see (starter code, the buggy program, single Parsons lines). Repeating 40% or more of the rest is refused, or two runs for a short secret such as a one-token fix. Reviewed hints go through the same check. For these exercises `explain_step` and `why_wrong` also may not state a corrected line: they point at the problem. `full_explanation` explains the approach in words, and `similar_example` works a different problem, which may contain code. The full solution is only ever the owner's, shown in the result after the student answers. The check catches copying, not paraphrase: renamed variables or rewritten logic get through, which is why the prompt rule and the eval cases (`code_solution` tag) exist as well.
- If a reviewed hint of exactly the requested strength exists it is served without a model call. If the model is off, over quota, slow, or returns unusable output, a reviewed hint of the same or a weaker strength is served as a fallback. If there is none, the normalized AI error is returned (`503 ai_unavailable`, `429 ai_quota_exceeded` or `ai_rate_limited`, `504 ai_timeout`, `502 ai_invalid_output`) with no provider detail.
- Reveal rules: `403 help_disabled_in_exam` and `403 help_disabled_in_session` (reveal mode `end`). In a requeue session, after a wrong first answer and before its retry is answered, only `small_hint` and `why_wrong` are allowed (`403 help_not_available_yet` otherwise), no passages are used, and the text is checked for the answer.
- Other errors: `401`, `404` (another user's or missing session), `409 stale_turn` (not the current question, or the student moved on while the answer was generated), `409 session_paused`, `409 session_completed`, `409 no_wrong_answer` (`why_wrong` before any wrong answer on that question).
- With `Accept: text/event-stream` the validated text is sent as `event: text` chunks and then `event: done` with the same JSON as above. Nothing is sent before the whole answer has been checked, so this does not make the first words arrive sooner.

### "Why was I wrong?"

`POST /api/attempts/:id/explain` (no body) explains one stored answer of the signed-in student. It returns `{ explanation: { id, attemptId, likelyThinking, whyItFails, checkNextTime, citations, sourceSupported, uncertainty?, helpful } }`, private and uncached. The text is AI-generated and not reviewed; the page labels it so. The stored attempt, its grade and its assistance level are only read.

- **When.** Any answer that is wrong or could not be checked, in any session of yours, also long after it ended. What may be said follows what you may already see of that answer. Nothing to see yet (an exam or an end-of-session set still running): `403 help_disabled_in_exam` or `403 help_not_available_yet`. An answer that counts as correct, after any grade change: `409 nothing_to_explain`.
- **Before a retry** (requeue, wrong first answer): the reply must not give the answer away, no course passage is used, and it is recorded as help with the retry (a `help_events` row for pass 2, `why_wrong`, `next_step_hint`), so the retry counts as answered with help.
- **Once the answer is shown:** it may refer to the correct answer and cite passages of the course. For code exercises it never writes the solution, a fix or the lines in order, in any state.
- **What the model is given:** the question, your answer, what differs (as under "what was wrong"), the author's note on that answer (only one you may see), up to two earlier wrong answers to the same question, and course passages. No name, email or id. All of it is marked as data, not instructions.
- **Checks on the reply:** it must have the three parts, pass the same leak checks as tutor help, and name choices by their text, never by a letter. Otherwise `502 ai_invalid_output` and nothing is stored.
- **Stored, one per answer and level.** Asking again returns the same text without a model call or quota, also with AI off. Two requests at once make one call: the second waits for the first.
- Errors: `401`, `404` (not your answer), and, when a new explanation is needed, the AI errors (`503 ai_unavailable`, `403 consent_required`, `429`, `502`, `504`).

`PATCH /api/attempts/:id/explain` `{ explanationId, helpful }` records the answer to "Did this help?" (it can be changed). `404` unless the explanation belongs to that answer of yours.

## Notes about wrong answers

A question may carry notes its author wrote. They are part of the revision (`answerNotes`), are
answer data, and are set with the question's other content in `POST /api/question-sets/:setId/questions`
and `PATCH /api/questions/:id`:

| Type | Field |
| --- | --- |
| Multiple choice | `choiceNotes`: `{ "<optionId>": "note" }`, wrong options only |
| Short answer, predict the output | `wrongAnswers`: `[{ "answer", "note" }]` |
| Fill in the blanks | `wrongBlankAnswers`: `[{ "blank", "answer", "note" }]`, blanks counting from 0 |

A note is at most 500 characters; a question has at most 20 common wrong answers. Sending an empty
value removes the notes; leaving the field out keeps them. The notes of a removed option or blank,
or of an option that becomes correct, are dropped. Every copy of a revision keeps them: editing,
shuffling, rewrites, review decisions, sharing and joining, and the account export. A rewrite that
varies the numbers is the exception, as for the explanation: notes about the old numbers would be
wrong.

A student receives only the notes that fit their own answer, as `result.notes`
(`[{ note, optionId?, blank? }]`), matched the way the answer is graded. There are none before an
answer, and none while results are held back (exam and end-of-session). While a retry is still to
come, a note that states the answer or names a choice by a letter is held back, and so are all
notes on a question with several correct choices (they would say which pick was wrong). Changing
only a note makes a new revision; earlier answers still count. "Why was I wrong?" is given the
same notes the student may see.

## AI consent

Every model call needs the signed-in user to have accepted the current AI data notice. Without it the route returns `403 consent_required` with `error.details.noticeVersion`, before any quota is used or the provider is called. Order of checks for AI routes: `401` signed out, `503 ai_unavailable` when AI is off, then `403 consent_required`. Saving proposals, editing and practice never need consent. A reviewed tutor hint is also not blocked, but a request that would call the model (including after a failed hint) is.

- `GET /api/ai/consent` returns `{ noticeVersion, accepted, notice: { title, paragraphs, termsUrl, termsLabel } }`, private and uncached.
- `POST /api/ai/consent` with `{ noticeVersion, accepted: true }` records acceptance and returns the same shape. Repeating it keeps the first time. A version other than the current one returns `409 notice_version_changed` (with the current `noticeVersion`) and records nothing. The user id and time come from the server.

The notice text and its version live in `src/lib/ai-consent.ts`. Change `AI_NOTICE_VERSION` whenever the wording changes in substance: every user is asked again before their next AI request. Older acceptance rows are kept. The wording follows [Google's Gemini API terms](https://ai.google.dev/gemini-api/terms) as read on 2026-11-06 for the unpaid tier (content and responses can be used to improve products and read by reviewers; no sensitive, confidential or personal information); recheck it when the tier or terms change. With `AUTH_DISABLED` one consent covers the single local user.

## AI usage limits and status

`GET /api/ai/status` (signed in) returns `200 { state, retryAt?, message }` with `Cache-Control: private, no-store`. `state` is `available`, `paused` (the provider ran out of quota; `retryAt` is when AI is tried again) or `disabled`. It reports server availability only, not whether you are under your own caps.

Every AI route (`/api/ai/*` and the tutor's model calls) can also answer `429 ai_rate_limited` (minute, hour, day or global cap; `error.details.retryAt` when known), `429 ai_busy`, `503 ai_paused` (`error.details.retryAt`) or `422 ai_input_too_large`. See [ai-model.md](ai-model.md) for the counting rules and defaults.

## AI (optional)

AI is off by default (`AI_PROVIDER=disabled`); practice never needs it. To enable Gemini, set `AI_PROVIDER=gemini` and a server-only `GEMINI_API_KEY` (optionally `GEMINI_MODEL`, see `docs/ai-model.md`). Keys never reach the browser: `npm run build && npm run check:bundle` fails if a secret appears in client output.

| Route | Purpose |
| --- | --- |
| `POST /api/ai/chat` | `{ message, history?, courseId?, questionSetId? }` -> short reply |
| `POST /api/ai/question-sets/:id/generate-questions` | `{ count?, topic? }` -> validated proposals, nothing saved |
| `POST /api/ai/question-sets/:id/save-proposals` | `{ proposals }` -> stored as excluded, `ai_proposed`, `generated_unreviewed` |
| `POST /api/ai/question-sets/:id/suggest-title` | -> `{ title }` |
| `POST /api/ai/questions/:id/rewrite` | `{ mode, hint? }` -> one `proposal`, nothing saved |
| `GET/POST /api/questions/:id/rewrites` | list / save a proposal (`{ mode, baseRevisionId, content }`); no AI needed |
| `POST /api/rewrites/:id/accept` | `{ confirmed: true, as?: "revision" \| "new_question" }` -> 201 (200 on replay) |
| `POST /api/rewrites/:id/dismiss` | -> 204 |

AI routes return `503 ai_unavailable` when AI is off. Saved proposals stay out of practice until you approve them (`PATCH /api/questions/:id` with `{"approve": true}`, which runs the content checks) and restore them (`POST /api/questions/:id/restore`); restore returns `409 needs_review` until then. Accepting a rewrite, either as a revision or as a new question, runs the same required checks and records the decision.

### Rewriting a question

`mode` is `rephrase` (new wording, same answer), `vary_numbers` (different numbers, a new answer) or `add_explanation`. The question must have a resolved answer (`409 unresolved_answer`), and `vary_numbers` needs a number in the prompt or code (`422 no_numbers_to_vary`, no quota used). The server checks the proposal against the original: the type never changes, a rephrase keeps the options, answer and numbers, an explanation changes nothing else, and varied numbers never reuse the old answer. Output that fails is retried once, then `502 ai_invalid_output`.

A proposal is never a revision. Saving it stores it in `question_rewrites`; the question stays playable and unchanged, and attempts are never touched. Accepting needs `confirmed: true`: `as: "revision"` (default) adds a new revision of the same question (`409 stale_proposal` if the question changed since), `as: "new_question"` adds it at the end of the set. Varied numbers stay `needs_review` (and out of scored practice) until accepted. Accepting twice is a no-op replay; a dismissed proposal gives `409 already_resolved`.

```sh
curl -b /tmp/quizzz-jar -X POST -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' \
  -d '{"mode":"rephrase"}' localhost:3000/api/ai/questions/<questionId>/rewrite
curl -b /tmp/quizzz-jar -X POST -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' \
  -d '{"message":"What is a list comprehension?"}' localhost:3000/api/ai/chat
curl -b /tmp/quizzz-jar -X POST -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' \
  -d '{"count":3,"topic":"loops"}' localhost:3000/api/ai/question-sets/<setId>/generate-questions
```

## Source passages (citations)

`GET /api/sources/segments/:segmentId` opens one passage of your own course material so a
citation can be shown and checked. It returns `{ segment }`:

```json
{
  "segment": {
    "id": "…", "sourceDocumentId": "…", "filename": "week2.docx",
    "text": "the passage, exactly as stored", "kind": "paragraph",
    "anchor": { "paragraphIndex": 4, "headingPath": ["Week 2", "Closures"] },
    "location": "paragraph 5, under \"Week 2 > Closures\""
  }
}
```

`location` is built only from the stored anchor: `page` and `slide` are 1-based, and
`paragraphIndex` (0-based) is shown as paragraph N+1. A Word file has no page numbers, so none are
claimed. A passage that is missing, or belongs to someone else, is the same `404 not_found`;
signed out is `401`. The response is `private, no-store`.

Inside the server, `findRelevantSegments` (`src/server/retrieval/segments.ts`) picks passages for
a question: the ones linked to the question's revision first, then full-text hits from the same
course, never another user's. `limit` (1 to 20, default 8) caps how many passages and `maxChars`
(1 to 20,000, default 8,000) caps the characters of passage text. A passage that does not fit is
skipped, never cut, so what is returned always equals what is stored. Search uses PostgreSQL's
`simple` configuration (no stemming), which suits code and identifiers; any word of the query may
match, and better matches rank higher. The index is a generated `search_vector` column with a GIN
index, so existing and new passages are indexed without any application code.

## Sample courses

Ready-made courses (one per language) that a student can copy into their account. The project owner supplies the checked content; see `fixtures/sample-courses/README.md` for the format, the template, and how to add one. With none present, the app shows none.

| Route | Purpose |
| --- | --- |
| `GET /api/samples` | Available samples (`language`, `title`, counts); empty when there are none |
| `POST /api/samples/:language/load` | Copy a sample into your account: `201` the first time, `200` with the same copy afterwards |

```sh
npm run samples:validate                                   # also runs in CI
npm run samples:load -- python --email you@example.com     # copy into an account from the CLI
curl -b /tmp/quizzz-jar localhost:3000/api/samples
curl -b /tmp/quizzz-jar -X POST -H 'Origin: http://localhost:3000' localhost:3000/api/samples/python/load
```

## Shared sets (tutor to students)

A tutor shares a question set; students who have the code add their own copy. **Sharing only distributes. Nothing flows back to the owner**: no API tells the owner who joined, how many did, or anything a student did with their copy, and the `shared_sets` table records no student. Tests check that the owner's share status is identical before and after students join, and never contains a student's id or email.

- `GET /api/question-sets/:id/share` (owner only): `{ share: { code, path, title, createdAt } | null, sharedCount, leftOutCount }`. `sharedCount` is the questions a copy gets now (only playable ones, by `classifyQuestion`); `leftOutCount` is the rest (excluded, waiting for review, no answer).
- `POST /api/question-sets/:id/share` publishes the set and returns the same shape. Publishing a set that is already shared returns its live code. `409 nothing_to_share` when nothing is playable; `409 shared_copy` for a student's copy of someone else's share (it cannot be re-shared).
- `DELETE /api/question-sets/:id/share` revokes the live code (`204`; `404` when not shared). Revoking only stops new copies: students keep theirs. Publishing again gives a new code.
- Codes are 12 characters from 31 unambiguous lowercase letters and digits (about 59 bits), generated with `crypto.randomInt`. Case, spaces and dashes are ignored when typed. Unknown and revoked codes are the same `404`. The join link is `/join/<code>`. Opening it signed out goes to sign-in (or sign-up) and comes back to the link (`?next=`, accepted only as a path inside the app).
- `GET /api/shared/:code` (signed in): `{ shared: { title, questionCount, copy: { courseId, questionSetId } | null, own } }`. It says nothing about the owner.
- `POST /api/shared/:code/join` `{ courseId }` (one of the caller's courses) or `{ newCourse: true }` (a new course named after the set, with the original course's subject and language). Returns `{ courseId, questionSetId, questionCount, alreadyJoined }`, `201` for a new copy and `200` when the caller already has one. That makes it idempotent per student and share, with an advisory lock for concurrent joins. Deleting the copy allows joining again. `409 own_share` for the owner's own share; `404` for another user's course.
- **The copy** is a normal question set owned by the student (`origin = 'shared'`, `shared_set_id` pointing at the share). It holds the playable questions as they are at join time, in order: each current revision's content, origin and evidence status, a copy of its image (the bytes are duplicated into the student's storage under a new key), and its human-reviewed hints that cite no source. Source links and hints that cite the owner's course material are not copied, because that material is not shared. Later edits on either side never reach the other.
- Not yet in account export/delete: `shared_sets` and copies are covered by WP-E3.

## Content checks and the review queue

Generated and sample questions stay out of scored practice until the owner approves them, and
approving needs the required checks to pass. Checks are named, stored per revision
(`content_checks`, one `run_id` per complete run, validator version `b6.1`) and append-only:

| Check | Looks at | Required |
| --- | --- | --- |
| `schema_valid`, `supported_type` | the whole question | yes |
| `correct_option_count` | exactly one correct option for single choice, at least one for multiple | yes |
| `source_ids` | every cited passage exists, is the owner's and is in the course | yes |
| `excerpt_fidelity` | a quoted excerpt appears in its passage (case, spacing and Unicode form ignored) | yes |
| `explanation_answer_agreement` | an explicit "The answer is B" matches the key; prose without one is not guessed at | yes |
| `imported_key_agreement` | the answer differs from the one the question was imported with | no: the owner must give a reason |

Each is `pass`, `fail` or `not_applicable`. `not_applicable` means there was nothing to look at;
it is never shown or treated as a pass, and nothing is called "verified". Structural checks do
not prove an answer is educationally correct; the owner still decides. Approval is recorded as
`human_reviewed`, with a row in `content_review_decisions` (reviewer, the check run, and the
reason when the imported answer is kept). The imported revision is never changed.

| Route | Purpose |
| --- | --- |
| `GET /api/courses/:id/review-queue` | `{ questions, rewrites }`: AI and sample questions waiting for review, and pending AI rewrites, each with live check results, the imported key if it differs, and cited passages. Contains answer keys: owner only, `no-store`. |
| `POST /api/question-revisions/:id/approve` | `{ confirmed: true, keyConflictReason? }` approves the current revision after fresh checks. A generated proposal is brought back into practice; one you excluded yourself stays excluded |
| `POST /api/question-revisions/:id/reject` | `{ confirmed: true }` adds a rejected revision and excludes the question |
| `POST /api/question-revisions/:id/edit` | `{ patch, citations?: [{ segmentId, excerpt? }] }` edits into a new revision that still waits for review. Citations that do not exist or are not yours are not linked and stay as a failed `source_ids` on that revision |
| `POST /api/courses/:id/review-queue/approve-selected` | `{ confirmed: true, revisionIds }` (1 to 50): all or nothing |

Errors: `404` for another user's course or revision, `409 stale_revision` when the question
changed since it was opened, `409 checks_failed` (with `details.failed`),
`409 key_conflict_reason_required`, `409 bulk_blocked` (with `details.problems`).
`POST /api/rewrites/:id/accept` runs the same checks and also takes `keyConflictReason`.

Existing content: `npm run content:backfill` reports approved generated or sample questions that
now fail a required check; `npm run content:backfill -- --apply` records the checks and sends
those back to review as a new revision (nothing is deleted, attempts are untouched).

## Topics, contrasts and question tags

Topics (the `concepts` table) group a course's questions, for example "loops", "list vs dict".
A topic has a name (unique per course, at most 60 topics), a description, and method tags. A
**contrast** pairs two topics students mix up and always carries a distinguishing clue (empty
text is refused). A question is tagged with topics as `primary` or `secondary`. Everything is
owner-only; another user's course, topic or question answers `404`.

AI suggestions are drafts: the topic, the contrast, and each suggested question tag are saved
with `origin: ai_proposed` and `approved: false`, and count for nothing (no evidence, no
selection) until the owner accepts them. The owner can edit a suggestion first.

| Route | Purpose |
| --- | --- |
| `GET /api/courses/:id/concepts` | `{ concepts, contrasts }`, including suggestions. Each topic has `questionCount` (accepted tags) and `suggestedQuestionCount` |
| `POST /api/courses/:id/concepts` | `{ name, description?, methodTags? }`; `409 duplicate_topic`, `409 too_many_topics` |
| `PATCH /api/courses/:id/concepts/:conceptId` | Edit fields; `{ approve: true }` accepts a suggestion and its proposed question tags |
| `DELETE /api/courses/:id/concepts/:conceptId` | Removes the topic, its tags and contrasts, and its evidence counters. Attempts are never touched |
| `POST /api/courses/:id/concepts/:conceptId/merge` | `{ intoId }`: moves tags, contrasts and evidence into the other topic, then removes this one |
| `POST /api/courses/:id/contrasts` | `{ conceptAId, conceptBId, distinguishingClue }`; the pair is stored once whatever the order (`409 duplicate_contrast`) |
| `PATCH` / `DELETE /api/courses/:id/contrasts/:contrastId` | Edit the clue (never empty), accept with `{ approve: true }`, or remove |
| `GET` / `PUT /api/questions/:id/concepts` | Read the tags (suggestions included), or replace them with `{ concepts: [{ conceptId, role }] }`. Saved tags are accepted |
| `POST /api/ai/suggest-concepts` | `{ courseId }` (needs AI on and consent). `202 { job }` for a `suggest_concepts` job (one model call, up to 40 question prompts sent as delimited data). `409 not_enough_questions` below three questions |

**Topic names.** A course's topic names are unique without regard to capitals or spacing: creating or renaming to a taken one is `409 duplicate_topic`, also for two requests at once, and an AI suggestion with a taken name reuses that topic. A topic may change the capitals of its own name. Courses that already hold two such names keep both.

**Sessions.** `POST /api/sessions` also takes `{ courseId, mode: "mixed", timeBudgetMinutes }` and
`{ courseId, mode: "learn", topicId, timeBudgetMinutes }` (see [planner.md](planner.md)). Mixed
practice that lacks variety answers `200 { limitation: "not_enough_variety", details: { contrasts,
reasons } }`. When a question has `current.methodChoice`, the answer must include
`methodChoice` (one of those topic ids); otherwise it must not (`400 invalid_response`). Results
of answered mixed questions carry `contrast` (topics, clue, which one it was, the pick), and the
session results carry `method: { asked, correct }`.

**Topic evidence.** `concept_evidence` is filled in the same transaction as the answer, for the
topics (accepted topic, accepted tag) of the question. Only a first-try (`pass 1`), `scored`,
server-checked, `correct` answer counts: `independent_correct` when no help was used,
`assisted_correct` otherwise. Retries, practice, self-checked code and uncertain outcomes never
count, and an idempotent replay does not count twice. `new_problem_checks` is still unused
(variants, D3).

## Worked solutions

A worked solution is the ordered steps of one method for one question revision. Owner only
(another user's question or solution answers `404`); it contains the answer, so responses are
`no-store`. Code keeps its indentation.

| Route | Purpose |
| --- | --- |
| `GET /api/questions/:id/solutions` | `{ solutions }` with steps; `current: false` when the question changed after it was written |
| `POST /api/questions/:id/solutions` | `{ methodLabel, steps: [{ instruction, code, explanation?, alternatives?, dependsOn?, sourceSegmentIds? }] }` (2 to 20 steps). `dependsOn` lists earlier step positions; left out means all of them |
| `PUT /api/solutions/:id` | Saves a new version on the current revision; the old one is kept as `superseded` |
| `DELETE /api/solutions/:id` | Marks it `superseded` |

Owner-written solutions pass the structural checks above and are stored `human_reviewed`. Only
reviewed solutions of the current revision are used in activities. There is no AI drafting of
solutions.

**Step grading** (`src/server/grading/steps.ts`) compares code, ignoring blank lines, common
indentation and spacing around punctuation. An answer is right when it matches any step that may
come next in any solution consistent with what is already written: listed alternative wordings,
independent steps in another order, and another method are all accepted.

## Guided examples (worked and faded)

Supported practice on a worked solution. Owner only (`404` otherwise). Blank steps are sent as
their instruction only, never their code.

| Route | Purpose |
| --- | --- |
| `POST /api/guided` | `{ questionId }`, "walk me through a similar example". `201 { available: true, activity }`, or `200 { available: false, reason }` |
| `GET /api/guided/:id` | The activity: `level` (blank steps from the end; 0 is a worked example), `steps[{ instruction, state, code, explanation }]`, `remaining`, `canFade` |
| `POST /api/guided/:id/steps` | `{ answer, idempotencyKey }` → `{ matched, activity }` |
| `POST /api/guided/:id/support` | `{ action }`: `reveal` the next step, `fade` one more (before answering), or `finish` a read example |
| `POST /api/guided/:id/follow-up` | `201 { sessionId }`: a different related question as an ordinary scored session; `{ sessionId: null }` when there is none |

- **Which example:** a question with a reviewed solution that shares a topic with the stuck one
  (else the same question set), preferring a different question. A question still awaiting an
  answer in a live session is never used, and a live practice exam turns examples off (`403`).
- **Fading** (`src/server/guided/policy.ts`): the first level comes from the topic's independent
  recalls (0 recalls: fully worked); success removes one step of support, two or more wrong step
  answers restore one, a revealed step keeps the level.
- **Evidence:** example and step answers are never attempts, so they count for nothing
  independent. Seeing an example counts as having seen that question, so recalling it the same day
  is not a delayed check. Questions used as examples are excluded rather than deleted.

## Question templates and variants

A template says which values of a question may change and how the answer is computed. Owner only
(`404` otherwise). No model is involved.

| Route | Purpose |
| --- | --- |
| `GET /api/questions/:id/template` | `{ template, variants }` |
| `PUT /api/questions/:id/template` | `{ prompt, parameters, answer, distractors? }`. Refused (`400 bad_template`) unless it can make a valid question; returns one `example` |
| `DELETE /api/questions/:id/template` | Removes it; variants already made stay |
| `POST /api/questions/:id/variants` | `{ count }` (1 to 10) → `{ created, withheld }`. `withheld` says why fewer were made |

- **Parameters:** `{ name, min, max }` (integers) or `{ name, choices }`. `{name}` in the prompt
  marks where each goes.
- **Expressions** (`src/lib/variants/expression.ts`) are declarative, not code: arithmetic with
  Python's rules, text, comparisons and a short list of functions (`abs`, `min`, `max`, `len`,
  `str`, `int`, `range_sum`, `range_count`). Each instance's answer is computed from its own
  values; the parent's answer is never copied.
- **Variants** are new questions, `excluded`, origin `template_variant`, `needs_review`: they enter
  the review queue with the content checks and are practised only once approved. They keep the
  parent's topics. Values are never reused for the same parent, and the parent is never repeated.
- A question with a template refuses the AI "vary numbers" rewrite (`409 use_template`).
- **Limit:** templates cover what these expressions can compute. A question whose answer needs a
  program run has to be written by hand.

## Learn a topic

Predictions first, then the material, then each prediction is resolved. Predictions are ungraded:
they are stored apart from attempts and never change review dates, topic evidence or results.
Owner only (`404` otherwise). A live practice exam turns lessons off (`403`).

| Route | Purpose |
| --- | --- |
| `POST /api/lessons` | `{ conceptId }`. `201` new, `200` resumed, or `200 { available: false, reason }` |
| `GET /api/lessons/:id` | `phase`: `predicting` (questions only), `learning` (material shown), `completed` |
| `PUT /api/lessons/:id/predictions/:predictionId` | `{ answer: "predicted", response }`, `{ answer: "unsure" }` or `{ answer: "skipped" }`. Once only |
| `POST /api/lessons/:id/predictions/:predictionId/resolve` | Shows that answer, the explanation and whether the prediction matched; only after all are made |
| `POST /api/lessons/:id/complete` | Needs every prediction that was not skipped to be resolved. Schedules the later check (2 days) |

- **Questions:** 2 or 3 playable questions of the topic (choice, short answer, output, blanks)
  that have a **linked passage**, which is the material shown. A question gets one when an import
  is published or AI drafts it from imported material (then it must be approved); questions
  written by hand have none, and nothing links a passage to them. With fewer than 2 the lesson is
  unavailable, and `reason` says how to get there. Questions waiting in a live session are never
  used.
- **Later check:** due topics show on the home page. Starting focused practice on the topic marks
  the check done.
- Focused practice leaves out questions whose answer was shown in a lesson or example in the last
  24 hours, when the topic has others.

## Progress

`GET /api/courses/:id/progress` (owner only, `404` otherwise), shown at `/courses/:id/progress`.
Counts for the course overall, by topic, by exercise type and by question set, computed from the
attempts on every read.

| State | Means |
| --- | --- |
| `not_practiced` | No answer that still counts |
| `with_support` | Answered, but never solved alone on a first try |
| `independent` | A first, scored, server-checked answer was right without help |
| `delayed_recall` | And again on a later day, with nothing of that question seen earlier that day |

- `newProblems`: questions solved on the very first try, on a later day than the group's first
  practice.
- Self-checked code passes are listed apart and never count as independent.
- Only questions that can be practised now are counted (excluded, reported and unreviewed ones are
  left out).
- **Changed answers:** an attempt counts only while its revision's type and answer key match the
  current one. Otherwise it is reported in `outdated`. No attempt is changed or removed.
- There is no readiness score or grade prediction.

## Reports and disputed grades

| Route | Purpose |
| --- | --- |
| `POST /api/questions/:id/reports` | `{ reason, details? }` (`wrong_answer`, `unclear`, `broken`, `other`). `201`, or `200` when already open |
| `POST /api/reports/:id/resolve` | `{ action: "fixed" \| "dismiss" }`. `fixed` needs an edit since the report (`409 not_changed`) |
| `POST /api/attempts/:id/override` | `{ outcome: "correct" \| "incorrect", reason }` |

Owner only (`404` otherwise).

- **Reported** questions have status `reported`: they are left out of new sessions, lessons and
  examples, and dropped from a running session if unanswered. Past answers stay. Only resolving
  the report brings them back. Open reports are listed on the course review page.
- **Disputed grades:** the attempt is never changed; the override is a separate record with its
  reason, one per attempt. The review schedule of that question is rebuilt from its stored answers
  with the override applied (same rule as answering), and topic evidence, progress and session
  results use the new grade. Not for practice exams, unfinished sessions or self-checked code.
- A retry that was or was not queued at the time is not changed afterwards.

## Your data: export and delete

| Route | Purpose |
| --- | --- |
| `POST /api/me/export` | A ZIP: `data/<table>.json` with your rows and `files/<storage key>` with your uploads and images. Built on each request and not kept on the server. Passwords and sign-in tokens are left out. |
| `DELETE /api/me` | `{ password }`. `204`. `403 wrong_password`, `429 too_many_tries` (5 per 15 minutes), `409 auth_disabled` when sign-in is turned off (the account is then the shared local one). |

Both are on the Settings page. The list of tables, and the order they are deleted in (children
before parents), is `src/server/account/tables.ts`; a test fails when a new table is missing from
it. Deletion is one transaction. The stored files are listed in `pending_file_deletions` inside it
and removed afterwards; if the server stops in between, it finishes at its next start. Copies that
other people made of your shared sets are theirs and stay.

## Error reports

`POST /api/errors` with `{ name, message, stack?, path }`, sent by the app itself when a page
crashes. `204`, also when the hourly limit is reached and nothing is saved. `401` when signed out. See
[error-reports.md](error-reports.md).

## Feedback

| Route | Purpose |
| --- | --- |
| `GET /api/feedback` | Your own messages, newest first: `{ id, kind, message, page, status, reply, createdAt }` |
| `POST /api/feedback` | `{ kind, message, mayEmail?, page?, clientKey }`. `201`, or `200` when that `clientKey` was already stored. `429 feedback_limit` after 10 in one day (your timezone) |

`kind` is `broken`, `confusing`, `idea` or `like`; `message` is 1 to 2,000 characters; `clientKey`
is a UUID the browser makes for one message. `page` is stored with ids replaced. Both `401` when
signed out. The owner reads and answers with `npm run feedback`: see [feedback.md](feedback.md).

## Accessibility preference

`PATCH /api/me` also takes `reduceMotion` (boolean, default `false`): turns animations off for the
account. The system's reduced-motion setting is followed either way.
