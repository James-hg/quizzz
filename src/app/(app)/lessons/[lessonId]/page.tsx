import type { Metadata } from "next";
import { TopicLesson } from "@/components/learn/TopicLesson";
import type { LessonView } from "@/server/lessons/service";
import { idParam, orNotFound, requirePageUser } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { getLesson } from "@/server/lessons/service";

export const metadata: Metadata = { title: "Learn a topic · Quizzz" };
export const dynamic = "force-dynamic";

export default async function LessonPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const user = await requirePageUser();
  const id = await idParam(params, "lessonId");
  const lesson = await orNotFound(getLesson(getDb(), user.id, id));
  return (
    <div className="stack page-narrow">
      <h1>Learn: {lesson.topic}</h1>
      <TopicLesson initial={JSON.parse(JSON.stringify(lesson)) as LessonView} />
    </div>
  );
}
