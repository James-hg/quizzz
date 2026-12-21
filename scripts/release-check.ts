// Release checks that need the database: npm run release:check
import { createDb } from "../src/server/db";
import { uncheckedWriteCode } from "../src/server/release/checks";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const { client, db } = createDb(url, 1);
try {
  const unchecked = await uncheckedWriteCode(db);
  if (unchecked.length > 0) {
    console.error(
      `${unchecked.length} write-code question(s) have no passing reference check, so they are left out of practice until saved again in the editor:`,
    );
    for (const row of unchecked) console.error(`  ${row.questionId}`);
    process.exitCode = 1;
  } else {
    console.log("Every practisable write-code question has a passing reference check.");
  }
} finally {
  await client.end();
}
