import { FEEDBACK_KIND_LABELS, FEEDBACK_STATUS_LABELS } from "@/lib/schemas/feedback";
import type { listAllFeedback } from "./service";

/**
 * Students' text made safe to print: no control characters, so it cannot move the cursor or
 * colour the terminal, and no characters that reorder the line. Line breaks stay, each new line
 * indented so a message cannot pass itself off as another one.
 */
export function printable(text: string, indent = "  "): string {
  return text
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .map((line) =>
      line
        .replace(/\t/g, " ")
        .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ""),
    )
    .join(`\n${indent}`);
}

const when = (date: Date) => `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function formatFeedback(row: Awaited<ReturnType<typeof listAllFeedback>>[number]): string {
  const facts = [row.page, row.browser, row.release && `release ${row.release}`]
    .filter(Boolean)
    .join(" · ");
  return [
    `[${FEEDBACK_STATUS_LABELS[row.status]}] ${FEEDBACK_KIND_LABELS[row.kind]} · ${when(row.createdAt)}`,
    `  ${printable(row.message)}`,
    ...(facts ? [`  ${printable(facts)}`] : []),
    ...(row.email ? [`  may email: ${printable(row.email)}`] : []),
    ...(row.reply ? [`  your reply: ${printable(row.reply)}`] : []),
    `  id ${row.id}`,
  ].join("\n");
}
