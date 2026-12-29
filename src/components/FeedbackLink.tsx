"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** A link to the Feedback page that remembers which page it was followed from. */
export function FeedbackLink({ className, children }: { className: string; children: ReactNode }) {
  const pathname = usePathname();
  const onFeedback = pathname === "/feedback";
  return (
    <Link
      href={onFeedback ? "/feedback" : `/feedback?from=${encodeURIComponent(pathname)}`}
      className={className}
      aria-current={onFeedback ? "page" : undefined}
    >
      {children}
    </Link>
  );
}
