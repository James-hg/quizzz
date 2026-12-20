import type { Metadata } from "next";
import Link from "next/link";
import { TopicsManager } from "@/components/TopicsManager";
import { idParam, orNotFound, requirePageUser } from "@/server/auth/page";
import { listConcepts, listTagging } from "@/server/concepts/service";
import { getCourse } from "@/server/content/courses";
import { getDb } from "@/server/db";

export const metadata: Metadata = { title: "Topics · Quizzz" };
export const dynamic = "force-dynamic";

export default async function TopicsPage({ params }: { params: Promise<{ courseId: string }> }) {
  const user = await requirePageUser();
  const db = getDb();
  const courseId = await idParam(params, "courseId");
  const course = await orNotFound(getCourse(db, user.id, courseId));
  const [overview, tagging] = await Promise.all([
    listConcepts(db, user.id, courseId),
    listTagging(db, user.id, courseId),
  ]);
  return (
    <div className="stack">
      <p className="crumbs">
        <Link href="/">Home</Link> / <Link href={`/courses/${course.id}`}>{course.title}</Link> /
        Topics
      </p>
      <h1>Topics</h1>
      <p className="muted">
        Group your questions into topics, and note which topics students mix up. Suggestions from
        the AI are drafts: they do nothing until you accept them.
      </p>
      <TopicsManager courseId={course.id} overview={overview} questions={tagging} />
    </div>
  );
}
