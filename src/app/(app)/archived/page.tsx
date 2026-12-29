import type { Metadata } from "next";
import Link from "next/link";
import { RestoreButton } from "@/components/ArchiveControls";
import { formatDate } from "@/lib/labels";
import { requirePageUser } from "@/server/auth/page";
import { listArchived, type RunningSession } from "@/server/content/archive";
import { getDb } from "@/server/db";

export const metadata: Metadata = { title: "Archived · Quizzz" };
export const dynamic = "force-dynamic";

function Running({ sessions }: { sessions: RunningSession[] }) {
  return sessions.map((s) => (
    <span key={s.sessionId} className="row row-between">
      <span className="small muted">Still running: {s.label}</span>
      <Link className="btn btn-small" href={s.path}>
        Resume
      </Link>
    </span>
  ));
}

export default async function ArchivedPage() {
  const user = await requirePageUser();
  const { courses, sets } = await listArchived(getDb(), user.id);

  return (
    <div className="stack page-narrow">
      <p className="crumbs">
        <Link href="/">Home</Link> / Archived
      </p>
      <h1>Archived</h1>
      {courses.length === 0 && sets.length === 0 ? (
        <p className="muted">Nothing is archived.</p>
      ) : (
        <p className="muted">
          These are out of your lists and start no new sessions. Your answers and progress are kept.
        </p>
      )}

      {courses.length > 0 ? (
        <section className="card" aria-labelledby="courses-heading">
          <h2 id="courses-heading">Courses</h2>
          <ul className="list">
            {courses.map((c) => (
              <li key={c.id} className="stack-sm">
                <div className="row row-between">
                  <span>
                    <Link href={`/courses/${c.id}`}>{c.title}</Link>
                    <br />
                    <span className="small muted">Archived {formatDate(c.archivedAt)}</span>
                  </span>
                  <RestoreButton target={{ kind: "course", id: c.id }} name={c.title} />
                </div>
                <Running sessions={c.running} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {sets.length > 0 ? (
        <section className="card" aria-labelledby="sets-heading">
          <h2 id="sets-heading">Question sets</h2>
          <ul className="list">
            {sets.map((s) => (
              <li key={s.id} className="stack-sm">
                <div className="row row-between">
                  <span>
                    <Link href={`/question-sets/${s.id}/edit`}>{s.title}</Link>{" "}
                    <span className="muted small">
                      · {s.courseTitle}
                      {s.courseArchivedAt ? " (course archived)" : ""}
                    </span>
                    <br />
                    <span className="small muted">Archived {formatDate(s.archivedAt)}</span>
                  </span>
                  <RestoreButton target={{ kind: "set", id: s.id }} name={s.title} />
                </div>
                <Running sessions={s.running} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
