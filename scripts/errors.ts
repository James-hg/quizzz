// Lists the crashes the app has recorded: npm run errors [-- --clear <id>|all]
import { desc, eq } from "drizzle-orm";
import { createDb } from "../src/server/db";
import { appErrors } from "../src/server/db/schema";

const url = process.env.DATABASE_URL;
const [flag, target] = process.argv.slice(2);
const isId = /^[0-9a-f-]{36}$/i.test(target ?? "");
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
if (flag && (flag !== "--clear" || (target !== "all" && !isId))) {
  console.error("Usage: npm run errors [-- --clear <id>|all]");
  process.exit(1);
}

const { client, db } = createDb(url, 1);
const when = (date: Date) => `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
try {
  if (flag) {
    const gone = await db
      .delete(appErrors)
      .where(target === "all" ? undefined : eq(appErrors.id, target!))
      .returning({ id: appErrors.id });
    console.log(`Cleared ${gone.length}.`);
  } else {
    const rows = await db.select().from(appErrors).orderBy(desc(appErrors.lastSeenAt)).limit(50);
    if (rows.length === 0) console.log("No errors recorded.");
    for (const row of rows) {
      console.log(`${row.name}: ${row.message}`);
      console.log(
        `  ${row.source}${row.route ? ` ${row.route}` : ""} · ${row.count}x · last ${when(row.lastSeenAt)} · first ${when(row.firstSeenAt)}`,
      );
      if (row.browser) console.log(`  ${row.browser}`);
      if (row.release) console.log(`  release ${row.release}`);
      if (row.stack) console.log(row.stack.replace(/^/gm, "    "));
      console.log(`  id ${row.id}\n`);
    }
    if (rows.length === 50) console.log("Showing the latest 50.");
  }
} finally {
  await client.end();
}
