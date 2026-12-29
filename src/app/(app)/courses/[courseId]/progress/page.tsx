import type { Metadata } from "next";
import Link from "next/link";
import { ProgressRow } from "@/components/ProgressTable";
import { idParam, orNotFound, requirePageUser } from "@/server/auth/page";
import { getCourse } from "@/server/content/courses";
import { getDb } from "@/server/db";
import { courseProgress } from "@/server/progress/service";

export const metadata: Metadata = { title: "Progress · Quizzz" };
export const dynamic = "force-dynamic";

export default async function ProgressPage({ params }: { params: Promise<{ courseId: string }> }) {
  const user = await requirePageUser();
  const db = getDb();
  const courseId = await idParam(params, "courseId");
  const course = await orNotFound(getCourse(db, user.id, courseId));
  const progress = await courseProgress(db, user.id, courseId);
  return (
    <div className="stack page-narrow">
      <p className="crumbs">
        <Link href={`/courses/${courseId}`}>{course.title}</Link>
      </p>
      <h1>Progress</h1>
      <p className="muted">
        These are records of what you have answered, not a readiness score. One right answer does
        not show that a topic is understood.
      </p>
      <p className="small">
        {progress.overall.questions} questions can be practiced: {progress.original} written or
        imported, {progress.generated} generated.
      </p>

      <section className="card stack-sm" aria-labelledby="topics-heading">
        <h2 id="topics-heading">By topic</h2>
        {progress.topics.length === 0 ? (
          <p className="muted">
            No topics yet. <Link href={`/courses/${courseId}/topics`}>Add topics</Link> to see
            progress by topic.
          </p>
        ) : (
          <ul className="list">
            {progress.topics.map((t) => (
              <ProgressRow key={t.id} name={t.name} summary={t} />
            ))}
          </ul>
        )}
        {progress.topics.length && progress.untagged ? (
          <p className="small muted">{progress.untagged} questions have no topic.</p>
        ) : null}
      </section>

      <section className="card stack-sm" aria-labelledby="types-heading">
        <h2 id="types-heading">By exercise type</h2>
        <ul className="list">
          {progress.types.map((t) => (
            <ProgressRow key={t.type} name={t.label} summary={t} />
          ))}
        </ul>
      </section>

      <section className="card stack-sm" aria-labelledby="sets-heading">
        <h2 id="sets-heading">By question set</h2>
        <ul className="list">
          {progress.sets.map((s) => (
            <ProgressRow
              key={s.id}
              name={s.archived ? `${s.title} (archived)` : s.title}
              summary={s}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}
