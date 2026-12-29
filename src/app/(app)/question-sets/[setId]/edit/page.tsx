import type { Metadata } from "next";
import Link from "next/link";
import { ArchiveButton, RestoreButton } from "@/components/ArchiveControls";
import { QuestionEditor } from "@/components/editor/QuestionEditor";
import { AssistantPanel } from "@/components/AssistantPanel";
import { PracticeBlockedNotice } from "@/components/PracticeBlockedNotice";
import { RenameSetForm } from "@/components/RenameSetForm";
import { ShareSetPanel } from "@/components/ShareSetPanel";
import { StartPracticeButton } from "@/components/StartPracticeButton";
import { Alert } from "@/components/ui/Alert";
import type { OwnerQuestionView } from "@/lib/client/types";
import { formatDate } from "@/lib/labels";
import { countPlayability, parseFilter } from "@/lib/playability";
import { idParam, orNotFound, requirePageUser } from "@/server/auth/page";
import { listArchived } from "@/server/content/archive";
import { getCourse } from "@/server/content/courses";
import { getQuestionSet } from "@/server/content/question-sets";
import { listQuestions } from "@/server/content/questions";
import { listPendingRewritesForSet } from "@/server/content/rewrites";
import { getDb } from "@/server/db";
import { getEnv } from "@/server/env";
import { getShareStatus } from "@/server/sharing/service";
import { listSetHistory } from "@/server/sessions/history";

export const metadata: Metadata = { title: "Edit questions · Quizzz" };
export const dynamic = "force-dynamic";

export default async function EditSetPage({
  params,
  searchParams,
}: {
  params: Promise<{ setId: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const user = await requirePageUser();
  const db = getDb();
  const setId = await idParam(params, "setId");
  const filter = parseFilter((await searchParams).filter);
  const set = await orNotFound(getQuestionSet(db, user.id, setId));
  const [course, questions, history, pendingRewrites, share] = await Promise.all([
    getCourse(db, user.id, set.courseId),
    listQuestions(db, user.id, setId),
    listSetHistory(db, user.id, setId),
    listPendingRewritesForSet(db, user.id, setId),
    set.origin === "shared" ? null : getShareStatus(db, user.id, setId),
  ]);
  const away = set.archivedAt !== null || course.archivedAt !== null;
  // A session started before the set was archived can still be finished.
  const running = away
    ? Object.values(await listArchived(db, user.id))
        .flatMap((list) => list.flatMap((item) => item.running))
        .find((session) => session.questionSetId === set.id)
    : undefined;
  // Dates become strings across the server/client boundary.
  const initial = JSON.parse(JSON.stringify(questions)) as OwnerQuestionView[];
  const counts = countPlayability(
    questions.map((q) => ({
      status: q.status,
      evidenceStatus: q.evidenceStatus,
      answerKind: q.answerKey.kind,
    })),
  );

  return (
    <div className="stack">
      <p className="crumbs">
        <Link href="/">Home</Link> / <Link href={`/courses/${course.id}`}>{course.title}</Link> /{" "}
        {set.title}
      </p>
      <div className="page-head">
        <div>
          <h1>{set.title}</h1>
          <p className="muted">
            {questions.length} {questions.length === 1 ? "question" : "questions"}
            {counts.playable !== counts.total ? ` · ${counts.playable} ready to practise` : ""}
          </p>
        </div>
        {!away ? (
          <StartPracticeButton
            questionSetId={set.id}
            disabled={counts.playable === 0}
            label="Practice this set"
          />
        ) : running ? (
          <Link className="btn btn-primary" href={running.path}>
            Resume
          </Link>
        ) : null}
      </div>

      {set.archivedAt ? (
        <div className="stack-sm">
          <Alert tone="warning">
            This question set is archived. It starts no new sessions; one already running can be
            finished.
          </Alert>
          <div>
            <RestoreButton target={{ kind: "set", id: set.id }} name={set.title} />
          </div>
        </div>
      ) : course.archivedAt ? (
        <Alert tone="warning">
          This set&apos;s course is archived. <Link href="/archived">Restore the course</Link> to
          practise it.
        </Alert>
      ) : null}

      <PracticeBlockedNotice questionSetId={set.id} counts={counts} inEditor />

      <QuestionEditor
        questionSetId={set.id}
        questions={initial}
        filter={filter}
        maxImageBytes={getEnv().MAX_IMAGE_BYTES}
        aiEnabled={getEnv().AI_PROVIDER !== "disabled"}
        rewrites={JSON.parse(JSON.stringify(pendingRewrites))}
        language={course.language}
      />

      <AssistantPanel
        enabled={getEnv().AI_PROVIDER !== "disabled"}
        questionSetId={set.id}
        courseId={course.id}
        setTitle={set.title}
        questions={initial}
      />

      {history.length > 0 ? (
        <section className="card" aria-labelledby="history-heading">
          <h2 id="history-heading">Past sessions</h2>
          <ul className="list">
            {history.map((h) => (
              <li key={h.sessionId} className="row row-between">
                <span>{formatDate(h.completedAt)}</span>
                <span>
                  {h.correct} correct of {h.answered} answered
                  <span className="muted small"> ({h.totalItems} questions)</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {share ? (
        <ShareSetPanel setId={set.id} initial={share} archived={away} />
      ) : (
        <p className="small muted">
          This is your copy of a set your tutor shared. It is yours to practise and edit; your tutor
          doesn&apos;t see it.
        </p>
      )}

      <details className="card">
        <summary>Set settings</summary>
        <div className="stack" style={{ marginTop: "1rem" }}>
          {set.archivedAt ? null : (
            <ArchiveButton target={{ kind: "set", id: set.id }} shared={Boolean(share?.share)} />
          )}
          <RenameSetForm setId={set.id} title={set.title} courseId={course.id} />
        </div>
      </details>
    </div>
  );
}
