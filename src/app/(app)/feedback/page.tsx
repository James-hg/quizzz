import type { Metadata } from "next";
import { FeedbackForm } from "@/components/FeedbackForm";
import { safeNextPath } from "@/lib/next-path";
import { FEEDBACK_KIND_LABELS, FEEDBACK_STATUS_LABELS } from "@/lib/schemas/feedback";
import { describeRoute } from "@/server/app-errors/describe";
import { requirePageUser } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { listOwnFeedback } from "@/server/feedback/service";

export const metadata: Metadata = { title: "Feedback · Quizzz" };
export const dynamic = "force-dynamic";

export default async function FeedbackPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const user = await requirePageUser();
  const from = safeNextPath((await searchParams).from);
  const messages = await listOwnFeedback(getDb(), user.id);
  const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: user.timezone });

  return (
    <div className="stack page-narrow">
      <h1>Feedback</h1>
      <div>
        <p>
          Tell us what is broken, confusing or missing, or what you like. The person who runs this
          app reads it, not other students.
        </p>
        <p>
          Your browser and system (such as “Chrome on macOS”) are sent too, to help find problems.
          For a wrong or unclear question, use “Report a problem” on that question instead.
        </p>
      </div>
      <FeedbackForm from={from ? describeRoute(from) : null} />
      <section className="stack-sm" aria-labelledby="sent-heading">
        <h2 id="sent-heading">Your messages</h2>
        {messages.length === 0 ? <p className="muted">You have not sent any yet.</p> : null}
        {messages.map((m) => (
          <article key={m.id} className="card stack-sm">
            <div className="row row-between">
              <h3>{FEEDBACK_KIND_LABELS[m.kind]}</h3>
              <span className={`badge ${m.status === "done" ? "badge-ok" : ""}`}>
                {FEEDBACK_STATUS_LABELS[m.status]}
              </span>
            </div>
            <p className="typed">{m.message}</p>
            <p className="small muted">
              <time dateTime={m.createdAt.toISOString()}>{date.format(m.createdAt)}</time>
              {m.page ? (
                <>
                  {" · "}
                  <code>{m.page}</code>
                </>
              ) : null}
            </p>
            {m.reply ? (
              <div className="alert alert-info">
                <strong>Reply</strong>
                <p className="typed">{m.reply}</p>
              </div>
            ) : null}
          </article>
        ))}
      </section>
    </div>
  );
}
