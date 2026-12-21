import postgres from "postgres";

/** AI limits and the paused state are server-wide rows: start each run without them. */
export default async function globalSetup() {
  const sql = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
  await sql`delete from ai_call_leases`;
  await sql`delete from ai_rate_windows`;
  await sql`delete from ai_provider_state`;
  await sql`delete from rate_limit`;
  await sql.end();
}
