import type { Metadata } from "next";
import Link from "next/link";
import { TemplateEditor } from "@/components/editor/TemplateEditor";
import { idParam, orNotFound, requirePageUser } from "@/server/auth/page";
import { getQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { getTemplate } from "@/server/variants/service";

export const metadata: Metadata = { title: "Variants · Quizzz" };
export const dynamic = "force-dynamic";

export default async function VariantsPage({
  params,
}: {
  params: Promise<{ questionId: string }>;
}) {
  const user = await requirePageUser();
  const db = getDb();
  const questionId = await idParam(params, "questionId");
  const question = await orNotFound(getQuestion(db, user.id, questionId));
  const { template, variants } = await getTemplate(db, user.id, questionId);
  return (
    <div className="stack page-narrow">
      <p className="crumbs">
        <Link href={`/question-sets/${question.questionSetId}/edit`}>Back to the question set</Link>
      </p>
      <h1>Variants</h1>
      <p className="question-prompt">{question.prompt}</p>
      <p className="muted">
        Say which values may change and how the answer is computed. Each variant gets its own
        computed answer and waits in the review queue until you approve it.
      </p>
      <TemplateEditor
        questionId={questionId}
        prompt={question.prompt}
        template={template}
        variants={variants.map((v) => ({ questionId: v.questionId, prompt: v.prompt }))}
      />
    </div>
  );
}
