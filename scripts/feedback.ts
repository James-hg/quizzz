// Reads and answers what students sent from the Feedback page: see docs/feedback.md.
import { parseArgs } from "node:util";
import {
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  type FeedbackKind,
  type FeedbackStatus,
} from "../src/lib/schemas/feedback";
import { createDb } from "../src/server/db";
import {
  listAllFeedback,
  replyToFeedback,
  setFeedbackStatus,
} from "../src/server/feedback/service";
import { formatFeedback } from "../src/server/feedback/terminal";
import { cleanText } from "../src/server/text";

const LIMIT = 50;
const USAGE = `Usage:
  npm run feedback [-- --status <${FEEDBACK_STATUSES.join("|")}>] [--kind <${FEEDBACK_KINDS.join("|")}>]
  npm run feedback -- --set <id> <${FEEDBACK_STATUSES.join("|")}>
  npm run feedback -- --reply <id> "your answer"`;

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const oneOf = <T extends string>(all: readonly T[], value: string | undefined): T | undefined =>
  value === undefined || (all as readonly string[]).includes(value) ? (value as T) : fail(USAGE);

function read() {
  try {
    return parseArgs({
      options: {
        status: { type: "string" },
        kind: { type: "string" },
        set: { type: "string" },
        reply: { type: "string" },
      },
      allowPositionals: true,
    });
  } catch {
    return fail(USAGE);
  }
}

const { values, positionals } = read();
const id = values.set ?? values.reply;
const changes = [values.set, values.reply].filter((v) => v !== undefined).length;
if (changes > 1 || positionals.length !== changes) fail(USAGE);
if (id !== undefined && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) fail(USAGE);

const url = process.env.DATABASE_URL ?? fail("DATABASE_URL is required");
const { client, db } = createDb(url, 1);
try {
  if (values.set !== undefined) {
    const status = oneOf<FeedbackStatus>(FEEDBACK_STATUSES, positionals[0])!;
    const found = await setFeedbackStatus(db, values.set, status);
    console.log(found ? `Marked ${status}.` : "No message has that id.");
  } else if (values.reply !== undefined) {
    const reply = cleanText(positionals[0]!).trim() || fail(USAGE);
    const found = await replyToFeedback(db, values.reply, reply);
    console.log(
      found ? "Reply saved. They see it on the Feedback page." : "No message has that id.",
    );
  } else {
    const rows = await listAllFeedback(db, {
      status: oneOf<FeedbackStatus>(FEEDBACK_STATUSES, values.status),
      kind: oneOf<FeedbackKind>(FEEDBACK_KINDS, values.kind),
      limit: LIMIT,
    });
    if (rows.length === 0) console.log("No feedback.");
    for (const row of rows) console.log(`${formatFeedback(row)}\n`);
    if (rows.length === LIMIT) console.log(`Showing the latest ${LIMIT}.`);
  }
} finally {
  await client.end();
}
