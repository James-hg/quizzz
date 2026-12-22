import type { Metadata } from "next";
import { TryCode } from "@/components/code/TryCode";
import { requirePageUser } from "@/server/auth/page";

export const metadata: Metadata = { title: "Try code · Quizzz" };
export const dynamic = "force-dynamic";

export default async function TryCodePage() {
  await requirePageUser();
  return (
    <div className="stack page-narrow">
      <h1>Try code</h1>
      <p className="muted">
        Run Python, JavaScript or C right here in your browser. Your code is not sent anywhere and
        nothing is graded. Code can&apos;t use the network, and it is stopped after 5 seconds.
      </p>
      <TryCode />
    </div>
  );
}
