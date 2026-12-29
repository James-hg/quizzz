import { sql, type SQL } from "drizzle-orm";

/**
 * Every table that holds a user's data, with the rows that are theirs. One list serves both the
 * export and the deletion, so they cannot drift apart. The order is the deletion order: children
 * before parents, as the foreign keys (several `RESTRICT`) require. A table that is not listed
 * here must be listed in `SHARED_TABLES`; a test checks that every table is one or the other.
 */
export type OwnedTable = {
  table: string;
  where: (userId: string) => SQL;
  /** Columns left out of the export because they are credentials, not the user's content. */
  secret?: string[];
};

const sets = (u: string) => sql`select id from question_sets where owner_id = ${u}`;
const ownQuestions = (u: string) =>
  sql`select id from questions where question_set_id in (${sets(u)})`;
const ownRevisions = (u: string) =>
  sql`select id from question_revisions where question_id in (${ownQuestions(u)})`;
const ownCourses = (u: string) => sql`select id from courses where owner_id = ${u}`;
const ownDocuments = (u: string) => sql`select id from source_documents where owner_id = ${u}`;
const ownDrafts = (u: string) => sql`select id from import_drafts where owner_id = ${u}`;
const ownSolutions = (u: string) => sql`select id from worked_solutions where owner_id = ${u}`;
const ownLessons = (u: string) => sql`select id from topic_lessons where user_id = ${u}`;

const byUser = (u: string) => sql`user_id = ${u}`;
const byOwner = (u: string) => sql`owner_id = ${u}`;
const byRevision = (u: string) => sql`question_revision_id in (${ownRevisions(u)})`;

export const OWNED_TABLES: OwnedTable[] = [
  { table: "feedback", where: byUser },
  { table: "content_reports", where: byUser },
  { table: "grading_overrides", where: byUser },
  { table: "lesson_predictions", where: (u) => sql`lesson_id in (${ownLessons(u)})` },
  { table: "topic_lessons", where: byUser },
  { table: "step_attempts", where: byUser },
  { table: "guided_activities", where: byUser },
  { table: "help_events", where: byUser },
  { table: "answer_explanations", where: byUser },
  { table: "review_states", where: byUser },
  { table: "concept_evidence", where: byUser },
  { table: "question_concepts", where: (u) => sql`question_id in (${ownQuestions(u)})` },
  { table: "concept_contrasts", where: (u) => sql`course_id in (${ownCourses(u)})` },
  { table: "concepts", where: byOwner },
  { table: "attempts", where: byUser },
  { table: "study_sessions", where: byUser },
  {
    table: "generated_variants",
    where: (u) => sql`question_id in (${ownQuestions(u)})`,
  },
  { table: "variant_templates", where: byOwner },
  { table: "solution_steps", where: (u) => sql`solution_id in (${ownSolutions(u)})` },
  { table: "worked_solutions", where: byOwner },
  { table: "question_rewrites", where: byOwner },
  { table: "approved_hints", where: byRevision },
  { table: "content_checks", where: byRevision },
  { table: "content_review_decisions", where: byRevision },
  { table: "question_source_links", where: byRevision },
  { table: "question_revision_images", where: byRevision },
  { table: "question_revisions", where: (u) => sql`question_id in (${ownQuestions(u)})` },
  { table: "questions", where: (u) => sql`question_set_id in (${sets(u)})` },
  { table: "shared_sets", where: byOwner },
  { table: "import_draft_items", where: (u) => sql`draft_id in (${ownDrafts(u)})` },
  { table: "import_drafts", where: byOwner },
  { table: "content_jobs", where: byOwner },
  { table: "question_sets", where: byOwner },
  { table: "source_segments", where: (u) => sql`source_document_id in (${ownDocuments(u)})` },
  { table: "source_documents", where: byOwner },
  { table: "courses", where: byOwner },
  { table: "question_images", where: byOwner },
  { table: "ai_call_leases", where: byUser },
  { table: "ai_call_logs", where: byUser },
  { table: "ai_consents", where: byUser },
  { table: "ai_usage", where: byUser },
  { table: "ai_rate_windows", where: (u) => sql`subject = ${u}` },
  { table: "session", where: byUser, secret: ["token"] },
  {
    table: "account",
    where: byUser,
    secret: ["password", "access_token", "refresh_token", "id_token"],
  },
  { table: "user", where: (u) => sql`id = ${u}` },
];

/**
 * Tables with no user content of their own: server-wide state, login throttling and one-time
 * verification values (removed by identifier on deletion), the deletion queue, and crash
 * reports, which hold no user id.
 */
export const SHARED_TABLES = [
  "ai_provider_state",
  "scheduler_policies",
  "rate_limit",
  "verification",
  "pending_file_deletions",
  "app_errors",
];
