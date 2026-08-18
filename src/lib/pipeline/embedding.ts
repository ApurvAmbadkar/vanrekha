import type { Rng } from "@/lib/utils/rng";

/**
 * Embedding helpers.
 *
 * Deterministic seeded vectors so the demo dataset's stripe-pattern
 * embeddings are stable across builds. Real embeddings come out of a
 * trained stripe-embedding model (see src/lib/pipeline/real/); the
 * vectors themselves are normalized unit vectors so cosine similarity
 * is meaningful.
 */

/** FNV-1a string hash → deterministic RNG seed. */
export function hashStringToSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function normalize(v: number[]): number[] {
  const norm = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0));
  if (norm === 0) return v;
  return v.map((x) => x / norm);
}

export function randomUnitVector(rng: Rng, dim: number): number[] {
  const v = Array.from({ length: dim }, () => rng() * 2 - 1);
  return normalize(v);
}
