import { createClient } from "@supabase/supabase-js";
import { resolve } from "node:path";
import { mockDataStore } from "./mock/mock-store";
import { seedStore } from "./mock/seed";
import { createSupabaseDataStore } from "./supabase/store";
import { createFileDataStore } from "./file/file-store";

const MODE = process.env.DATA_STORE ?? "mock";

/**
 * The app's data store — the single swap point between implementations.
 *
 *   DATA_STORE=mock      → in-memory seeded demo dataset (default, no env needed)
 *   DATA_STORE=file      → JSON-file persistence (offline field use — a rest
 *                          house laptop with no internet; see file-store.ts)
 *   DATA_STORE=supabase  → SupabasePostgres tables (see supabase/migrations/0001_init.sql)
 *
 * All consumers import `store` from here only, so swapping the backend
 * never touches UI or pipeline code.
 */
export const store =
  MODE === "supabase"
    ? createSupabaseDataStore(createClient(requireUrl(), requireKey()))
    : MODE === "file"
      ? createFileDataStore(resolve(process.cwd(), process.env.DATA_FILE ?? "data/store.json"))
      : seedMock();

function seedMock() {
  // Demo dataset is deterministic and identical on every run/build.
  seedStore();
  return mockDataStore;
}

function requireUrl(): string {
  const url = process.env.SUPABASE_URL;
  if (!url) {
    throw new Error(
      "DATA_STORE=supabase requires SUPABASE_URL (see .env.example).",
    );
  }
  return url;
}

function requireKey(): string {
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (!key) {
    throw new Error(
      "DATA_STORE=supabase requires SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY (see .env.example).",
    );
  }
  return key;
}

/**
 * Which backend the app is running against — surfaced as a small header
 * indicator so REAL data and DEMO data are never silently mixed.
 *   DATA_STORE=mock      → DEMO (in-memory seeded dataset)
 *   DATA_STORE=file      → LOCAL (JSON-file persistence, offline field use)
 *   DATA_STORE=supabase  → SUPABASE (Postgres tables)
 */
export function dataSourceInfo(): {
  source: "mock" | "file" | "supabase";
  /** Short header label, e.g. "DEMO" / "LOCAL" / "SUPABASE". */
  label: string;
  /** True when the store is the in-memory demo dataset. */
  demo: boolean;
} {
  if (MODE === "supabase") return { source: "supabase", label: "SUPABASE", demo: false };
  if (MODE === "file") return { source: "file", label: "LOCAL", demo: false };
  return { source: "mock", label: "DEMO", demo: true };
}

export type * from "./types";
