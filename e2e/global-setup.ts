import postgres from "postgres";

/** AI limits and the paused state are server-wide rows: start and leave the database without them. */
export default async function clearServerWideState() {
  const sql = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
  await sql`delete from ai_call_leases`;
  await sql`delete from ai_rate_windows`;
  await sql`delete from ai_provider_state`;
  await sql`delete from rate_limit`;
  await sql`delete from app_errors`;
  await sql.end();
}
