import type { Metadata } from "next";
import Link from "next/link";
import { JoinSharedSet } from "@/components/JoinSharedSet";
import { NavBar } from "@/components/NavBar";
import { isAuthDisabled } from "@/server/auth/local-user";
import { orNotFound, requirePageUser } from "@/server/auth/page";
import { listCourses } from "@/server/content/courses";
import { getDb } from "@/server/db";
import { normalizeCode, previewShare } from "@/server/sharing/service";

export const metadata: Metadata = { title: "Join a shared set · Quizzz" };
export const dynamic = "force-dynamic";

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const raw = (await params).code;
  const code = normalizeCode(decodeURIComponent(raw));
  const user = await requirePageUser(`/join/${encodeURIComponent(code)}`);
  const db = getDb();
  const shared = await orNotFound(previewShare(db, user.id, code));
  const courses = shared.copy || shared.own ? [] : await listCourses(db, user.id);

  // Outside the (app) group on purpose: its layout sends signed-out visitors to sign in before
  // this page runs. Here sign-in comes back to the join link, with the code tidied up.
  return (
    <>
      <NavBar name={user.displayName ?? user.name} loginDisabled={isAuthDisabled()} />
      <main id="main" className="page">
        <div className="stack narrow">
          <p className="crumbs">
            <Link href="/">Home</Link> / Join a shared set
          </p>
          <section className="card stack" aria-labelledby="join-title">
            <h1 id="join-title">{shared.title}</h1>
            <p className="muted">
              {shared.questionCount} {shared.questionCount === 1 ? "question" : "questions"} shared
              by your tutor.
            </p>
            {shared.own ? (
              <p>This is your own set. Students who open this link get their own copy.</p>
            ) : shared.copy ? (
              <>
                <p>You already have a copy of this set.</p>
                <Link className="btn btn-primary" href={`/courses/${shared.copy.courseId}`}>
                  Open my copy
                </Link>
              </>
            ) : (
              <>
                <p className="small">
                  You get your own copy to practise and edit. Your tutor doesn&apos;t see that you
                  joined or how you do.
                </p>
                <JoinSharedSet
                  code={code}
                  courses={courses.map((c) => ({ id: c.id, title: c.title }))}
                />
              </>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
