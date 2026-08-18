/**
 * Tiger gallery — the enrollment side of real identification.
 *
 * A gallery entry stores one reference embedding per known tiger, built
 * from one or more real photos of that individual. Query embeddings are
 * matched against this gallery with cosine similarity (see match.ts).
 *
 * The gallery is intentionally a plain JSON file (`data/gallery.json`)
 * so it can be version-controlled, re-generated from
 * `data/gallery/<TIGER_ID>/*.jpg` via `scripts/seed-gallery.ts`, and
 * swapped for a database-backed store later without touching matching.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface GalleryEntry {
  tigerId: string;
  /** L2-normalized reference embedding (mean of the tiger's photos). */
  embedding: number[];
  /** Source photos the embedding was derived from (paths/URLs). */
  sources: string[];
  /** When the entry was created (ISO 8601). */
  createdAt: string;
}

export type Gallery = GalleryEntry[];

/** Convenience map form for matching. */
export type GalleryMap = Map<string, number[]>;

/** L2-normalize a vector in place of a copy. */
export function normalizeVector(v: number[]): number[] {
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm);
  if (norm === 0) return v;
  return v.map((x) => x / norm);
}

/**
 * Mean-pool a set of unit-norm embeddings into one unit-norm reference
 * embedding. Averaging in embedding space is a standard, cheap way to
 * build a gallery descriptor from several views of the same individual.
 */
export function meanNormalizedEmbedding(vectors: number[][]): number[] {
  if (vectors.length === 0) {
    throw new Error("Cannot build a gallery embedding from zero vectors");
  }
  const dim = vectors[0].length;
  const mean = new Array<number>(dim).fill(0);
  for (const v of vectors) {
    if (v.length !== dim) {
      throw new Error(
        `Embedding dimension mismatch: ${v.length} vs ${dim}`,
      );
    }
    for (let i = 0; i < dim; i++) mean[i] += v[i];
  }
  for (let i = 0; i < dim; i++) mean[i] /= vectors.length;
  return normalizeVector(mean);
}

export async function loadGalleryFromFile(path: string): Promise<Gallery> {
  const raw = await readFile(path, "utf8");
  const parsed = JSON.parse(raw) as Gallery;
  if (!Array.isArray(parsed)) {
    throw new Error(`Gallery file "${path}" is not a JSON array`);
  }
  return parsed;
}

export async function saveGalleryToFile(path: string, gallery: Gallery): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(gallery, null, 2)}\n`, "utf8");
}

export function galleryToMap(gallery: Gallery): GalleryMap {
  const map: GalleryMap = new Map();
  for (const entry of gallery) {
    map.set(entry.tigerId, entry.embedding);
  }
  return map;
}

export function galleryFromMap(map: GalleryMap, sourcesByTiger: Record<string, string[]> = {}): Gallery {
  const now = new Date().toISOString();
  return [...map.entries()].map(([tigerId, embedding]) => ({
    tigerId,
    embedding,
    sources: sourcesByTiger[tigerId] ?? [],
    createdAt: now,
  }));
}
