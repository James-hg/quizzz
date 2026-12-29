import type { Metadata } from "next";
import Link from "next/link";
import { CreateCourseForm } from "@/components/CourseForms";
import { JoinCodeForm } from "@/components/JoinCodeForm";
import { SampleCourses } from "@/components/SampleCourses";
import { TodaySession } from "@/components/TodaySession";
import { formatDate, LANGUAGE_LABELS } from "@/lib/labels";
import { requirePageUser } from "@/server/auth/page";
import { countArchived } from "@/server/content/archive";
import { listCourses } from "@/server/content/courses";
import { listLiveSessions, listRecentQuestionSets } from "@/server/content/overview";
import { getDb } from "@/server/db";
import { listLoadedSamples } from "@/server/samples/loader";
import { listAvailableSamples } from "@/server/samples/service";

export const metadata: Metadata = { title: "Home · Quizzz" };
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await requirePageUser();
  const db = getDb();
  const [courses, live, recent, samples, loadedSamples, archived] = await Promise.all([
    listCourses(db, user.id),
    listLiveSessions(db, user.id),
    listRecentQuestionSets(db, user.id),
    listAvailableSamples(),
    listLoadedSamples(db, user.id),
    countArchived(db, user.id),
  ]);

  return (
    <div className="stack">
      <h1>Your courses</h1>

      <TodaySession courses={courses.map((c) => ({ id: c.id, title: c.title }))} />

      {live.length > 0 ? (
        <section aria-labelledby="continue-heading" className="card">
          <h2 id="continue-heading">Continue where you left off</h2>
          <ul className="list">
            {live.map((s) => (
              <li key={s.sessionId} className="row row-between">
                <span>
                  <strong>{s.setTitle}</strong> <span className="muted">· {s.courseTitle}</span>
                  <br />
                  <span className="small muted">
                    {s.answered} of {s.total} answered {s.state === "paused" ? "· paused" : ""}
                  </span>
                </span>
                <Link
                  className="btn btn-primary"
                  href={`/question-sets/${s.questionSetId}/play/${s.sessionId}`}
                >
                  Resume
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {courses.length === 0 ? (
        <div className="card empty">
          <p>
            <strong>{archived > 0 ? "No courses here." : "No courses yet."}</strong>
          </p>
          <p>Create a course, then import a document or write your own questions.</p>
        </div>
      ) : (
        <ul className="grid list" aria-label="Courses">
          {courses.map((c) => (
            <li key={c.id} style={{ padding: 0, border: 0 }}>
              <Link className="card card-link" href={`/courses/${c.id}`}>
                <h3>{c.title}</h3>
                <p className="muted small">{c.subject}</p>
                <p className="row small">
                  {c.language ? <span className="badge">{LANGUAGE_LABELS[c.language]}</span> : null}
                  {c.examDate ? <span className="badge">Exam {formatDate(c.examDate)}</span> : null}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {archived > 0 ? (
        <p>
          <Link href="/archived">Archived ({archived})</Link>
        </p>
      ) : null}

      {recent.length > 0 ? (
        <section aria-labelledby="recent-heading" className="card">
          <h2 id="recent-heading">Recent question sets</h2>
          <ul className="list">
            {recent.map((s) => (
              <li key={s.id} className="row row-between">
                <span>
                  {s.title} <span className="muted small">· {s.courseTitle}</span>
                </span>
                <span className="row">
                  <Link href={`/question-sets/${s.id}/edit`}>Edit</Link>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <JoinCodeForm />

      <SampleCourses samples={samples} loaded={loadedSamples} />

      <CreateCourseForm />
    </div>
  );
}
