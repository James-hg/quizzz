import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { GuidedExample } from "@/components/learn/GuidedExample";
import { idParam, orNotFound, requirePageUser } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { courses } from "@/server/db/schema";
import { getGuided } from "@/server/guided/service";

export const metadata: Metadata = { title: "Worked example · Quizzz" };
export const dynamic = "force-dynamic";

export default async function GuidedPage({ params }: { params: Promise<{ activityId: string }> }) {
  const user = await requirePageUser();
  const db = getDb();
  const id = await idParam(params, "activityId");
  const activity = await orNotFound(getGuided(db, user.id, id));
  const [course] = await db
    .select({ language: courses.language })
    .from(courses)
    .where(eq(courses.id, activity.courseId));
  return (
    <div className="stack page-narrow">
      <h1>Worked example</h1>
      <GuidedExample initial={activity} language={course?.language ?? null} />
    </div>
  );
}
