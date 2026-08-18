/**
 * Seed a Supabase project with the exact deterministic demo dataset the
 * mock store uses, so the app's Supabase backend shows the full story
 * (6 tigers, 30 stations, 178 observations, engine-derived alerts,
 * review audit trail). The dataset is built by the shared
 * buildSeededData() — the same source the in-memory mock seeds from — so
 * both backends always tell the same story.
 *
 * Prereqs (see README → "Supabase (optional backend)"):
 *   1. Apply supabase/migrations/0001_init.sql in your project's SQL
 *      editor (tables + RLS policies).
 *   2. .env.local with DATA_STORE=supabase, SUPABASE_URL and
 *      SUPABASE_SERVICE_ROLE_KEY. The service-role key is required for
 *      seeding: under the migration's RLS policies the anon key can only
 *      SELECT — writes need the service role (or an authenticated user).
 *
 * Idempotent by default: upserts on primary keys, so re-running replaces
 * the seeded rows without touching anything else in the database. Pass
 * --reset to wipe ALL rows from the seeded tables first (children before
 * parents, FK-safe) for a guaranteed clean re-run.
 *
 * Usage:
 *   npm run seed:supabase             # upsert only (never deletes)
 *   npm run seed:supabase -- --reset  # clear all seeded tables, then re-seed
 */
import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { buildSeededData } from "@/lib/data/mock/seed";
import {
  alertToRow,
  observationToRow,
  reviewRecordToRow,
  stationToRow,
  tigerToRow,
} from "@/lib/data/supabase/mappers";

// Load .env.local (without overriding variables already in the process env).
if (existsSync(".env.local")) {
  process.loadEnvFile(".env.local");
} else if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const url = process.env.SUPABASE_URL;
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_ANON_KEY;

if (!url || !key) {
  console.error(
    "Missing Supabase credentials. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY\n" +
      "(or SUPABASE_ANON_KEY) in .env.local first — see .env.example.",
  );
  process.exit(1);
}

const client = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** `npm run seed:supabase -- --reset` wipes the seeded tables before upserting. */
const RESET = process.argv.includes("--reset");

/** Print a store failure with an RLS hint when relevant, then exit. */
function handleStoreError(
  table: string,
  error: { code?: string; message: string },
  op: string,
): never {
  console.error(`\nFailed to ${op} ${table}:`, error.message);
  if (String(error.code) === "42501" || /permission|policy/i.test(error.message)) {
    console.error(
      "This looks like an RLS rejection. Use SUPABASE_SERVICE_ROLE_KEY\n" +
        "(service role bypasses RLS) or an authenticated-user session —\n" +
        "the migration's policies only allow SELECT for the anon role.",
    );
  }
  process.exit(1);
}

/** Upsert rows in chunks (PostgREST request size limits). */
async function upsertRows(table: string, rows: object[]): Promise<void> {
  const CHUNK = 100;
  for (let i = 0; i < rows.length; i += CHUNK) {
    // Rows are mapper-produced plain objects; supabase-js's generic
    // upsert typing doesn't fit them, so cast through `never` here.
    const { error } = await client
      .from(table)
      .upsert(rows.slice(i, i + CHUNK) as never, { onConflict: "id" });
    if (error) handleStoreError(table, error, "upsert");
  }
  console.log(`  ${table}: ${rows.length} rows upserted`);
}

/**
 * Delete every row from a table. PostgREST requires a filter predicate on
 * DELETE, so we negate the table's primary key.
 */
async function clearTable(table: string, pkColumn: string): Promise<number> {
  const { count, error } = await client
    .from(table)
    .delete({ count: "exact" })
    .neq(pkColumn, "");
  if (error) handleStoreError(table, error, "clear");
  return count ?? 0;
}

async function countRows(table: string): Promise<number> {
  const { count, error } = await client
    .from(table)
    .select("id", { count: "exact", head: true });
  if (error) throw error;
  return count ?? 0;
}

async function main(): Promise<void> {
  const seeded = buildSeededData();

  if (RESET) {
    console.log("--reset: clearing ALL rows from the seeded tables first…");
    // Children before parents so FK constraints never block the deletes.
    const clearOrder: Array<[table: string, pkColumn: string]> = [
      ["review_records", "id"],
      ["processed_images", "image_hash"],
      ["observations", "id"],
      ["alerts", "id"],
      ["tigers", "id"],
      ["camera_stations", "id"],
    ];
    for (const [table, pk] of clearOrder) {
      const deleted = await clearTable(table, pk);
      console.log(`  ${table}: ${deleted} rows deleted`);
    }
  }

  console.log("Seeding Supabase with the deterministic demo dataset…");
  console.log(
    `  tigers=${seeded.tigers.length} stations=${seeded.stations.length}` +
      ` observations=${seeded.observations.length}` +
      ` alerts=${seeded.alerts.length} reviews=${seeded.reviews.length}`,
  );

  // Foreign-key order: parents first.
  await upsertRows("tigers", seeded.tigers.map(tigerToRow));
  await upsertRows("camera_stations", seeded.stations.map(stationToRow));
  await upsertRows("observations", seeded.observations.map(observationToRow));
  await upsertRows("alerts", seeded.alerts.map(alertToRow));
  await upsertRows("review_records", seeded.reviews.map(reviewRecordToRow));

  console.log("\nVerifying…");
  for (const table of [
    "tigers",
    "camera_stations",
    "observations",
    "alerts",
    "review_records",
  ]) {
    const count = await countRows(table).catch((e) => {
      console.error(`  ${table}: count failed (${e.message})`);
      return -1;
    });
    console.log(`  ${table}: ${count} rows in the database`);
  }
  console.log("\nDone. The app will now serve this data with DATA_STORE=supabase.");
}

main().catch((e) => {
  console.error("Seed failed:", e?.message ?? e);
  process.exit(1);
});
