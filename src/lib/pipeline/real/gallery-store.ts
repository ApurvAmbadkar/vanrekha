/**
 * Gallery persistence — the growing catalogue of known individuals.
 *
 * The catalogue used to be a static JSON file (`data/gallery.json`).
 * This module makes it a persistent, queryable store behind one
 * interface:
 *
 *   FileGalleryStore        — version-controllable JSON file (offline /
 *                             mock mode, exactly the existing format).
 *   SupabaseGalleryStore    — the app's Postgres backend: each known
 *                             individual is a row in the existing
 *                             `tigers` table, with the reference
 *                             embedding stored in `stripe_embedding`.
 *                             Queryable via PostgREST (and joins to
 *                             observations link each individual to every
 *                             image, station, timestamp and GPS fix).
 *
 * Both implement the same GalleryStore interface, so the identification
 * pipeline and the CLI never know which backend is running.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadGalleryFromFile, saveGalleryToFile, type Gallery } from "./gallery";

export interface GalleryStore {
  /** Load the full gallery. */
  load(): Promise<Gallery>;
  /** Persist the full gallery (caller passes the grown catalogue). */
  save(gallery: Gallery): Promise<void>;
  /** All known tiger IDs in the store (for collision-free allocation). */
  listIds(): Promise<string[]>;
}

/* ------------------------------------------------------------------ */
/* File-backed store                                                   */
/* ------------------------------------------------------------------ */

export class FileGalleryStore implements GalleryStore {
  constructor(private readonly path: string) {}

  async load(): Promise<Gallery> {
    try {
      return await loadGalleryFromFile(this.path);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  async save(gallery: Gallery): Promise<void> {
    await saveGalleryToFile(this.path, gallery);
  }

  async listIds(): Promise<string[]> {
    return (await this.load()).map((e) => e.tigerId);
  }
}

/* ------------------------------------------------------------------ */
/* Supabase-backed store                                               */
/* ------------------------------------------------------------------ */

/** Minimal row shape the store reads/writes on the tigers table. */
interface TigerRow {
  id: string;
  name: string | null;
  stripe_embedding: number[] | null;
}

export interface SupabaseGalleryStoreOptions {
  /** Table holding tigers. Defaults to the app's "tigers". */
  table?: string;
}

/**
 * Persist the gallery in the app's `tigers` table:
 *   - load(): every tiger with a `stripe_embedding` becomes a gallery
 *     entry (reference embedding = stripe_embedding).
 *   - save(): for each gallery tiger, upsert the reference embedding.
 *     Only the embedding + id/name columns are touched — other tiger
 *     metadata (sex, status, first/last seen…) is preserved via a
 *     per-row update that merges instead of clobbering.
 */
export class SupabaseGalleryStore implements GalleryStore {
  private readonly table: string;

  constructor(
    private readonly client: SupabaseClient,
    options: SupabaseGalleryStoreOptions = {},
  ) {
    this.table = options.table ?? "tigers";
  }

  async load(): Promise<Gallery> {
    const { data, error } = await this.client
      .from(this.table)
      .select("id, name, stripe_embedding")
      .not("stripe_embedding", "is", null);
    if (error) {
      throw new Error(`SupabaseGalleryStore.load: ${error.message}`);
    }
    const rows = (data ?? []) as unknown as TigerRow[];
    return rows.map((row) => ({
      tigerId: row.id,
      embedding: row.stripe_embedding ?? [],
      sources: [], // source provenance lives in the observations table
      createdAt: "",
    }));
  }

  async save(gallery: Gallery): Promise<void> {
    const now = new Date().toISOString();
    for (const entry of gallery) {
      // Merge: update only the embedding column so sex/status/notes/etc.
      // on existing tigers survive (PostgREST upsert would clobber them).
      const { error, count } = await this.client
        .from(this.table)
        .update({ stripe_embedding: entry.embedding }, { count: "exact" })
        .eq("id", entry.tigerId);
      if (error) {
        throw new Error(
          `SupabaseGalleryStore.save(${entry.tigerId}): ${error.message}`,
        );
      }
      if ((count ?? 0) === 0) {
        // New individual — insert a minimal tiger row.
        const { error: insertError } = await this.client.from(this.table).insert({
          id: entry.tigerId,
          name: entry.tigerId,
          stripe_embedding: entry.embedding,
          confidence: 0,
          first_seen: now,
          last_seen: now,
          sex: "unknown",
          status: "unknown",
        } as never);
        if (insertError) {
          throw new Error(
            `SupabaseGalleryStore.save(${entry.tigerId}): ${insertError.message}`,
          );
        }
      }
    }
  }

  async listIds(): Promise<string[]> {
    const { data, error } = await this.client
      .from(this.table)
      .select("id");
    if (error) {
      throw new Error(`SupabaseGalleryStore.listIds: ${error.message}`);
    }
    return ((data ?? []) as unknown as Array<{ id: string }>).map((r) => r.id);
  }
}
