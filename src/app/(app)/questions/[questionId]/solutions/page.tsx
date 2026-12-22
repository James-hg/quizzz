import type { Metadata } from "next";
import Link from "next/link";
import { SolutionsEditor, type SolutionView } from "@/components/editor/SolutionsEditor";
import { idParam, orNotFound, requirePageUser } from "@/server/auth/page";
import { getCourse } from "@/server/content/courses";
import { getQuestionSet } from "@/server/content/question-sets";
import { getQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { listSolutions } from "@/server/solutions/service";

export const metadata: Metadata = { title: "Worked solutions · Quizzz" };
export const dynamic = "force-dynamic";

export default async function SolutionsPage({
  params,
}: {
  params: Promise<{ questionId: string }>;
}) {
  const user = await requirePageUser();
  const db = getDb();
  const questionId = await idParam(params, "questionId");
  const question = await orNotFound(getQuestion(db, user.id, questionId));
  const set = await getQuestionSet(db, user.id, question.questionSetId);
  const course = await getCourse(db, user.id, set.courseId);
  const solutions = await listSolutions(db, user.id, questionId);
  return (
    <div className="stack page-narrow">
      <p className="crumbs">
        <Link href={`/question-sets/${question.questionSetId}/edit`}>Back to the question set</Link>
      </p>
      <h1>Worked solutions</h1>
      <p className="question-prompt">{question.prompt}</p>
      <p className="muted">
        Split a solution into steps. Practice can then show it as a worked example, or leave some
        steps for the student to fill in. Add a second solution for another method that is just as
        right.
      </p>
      <SolutionsEditor
        questionId={questionId}
        language={course.language}
        solutions={JSON.parse(JSON.stringify(solutions)) as SolutionView[]}
      />
    </div>
  );
}
