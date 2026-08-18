/**
 * Pure matching logic for the real identification stage.
 *
 * Applied to *real* embedding vectors (DINOv2 descriptors):
 *   - score >= match  → confident match, auto-assign
 *   - review <= score < match → tentative match → human review
 *   - score < review  → no match → new individual
 *
 * The thresholds below are PROTOTYPE defaults, NOT scientifically
 * validated Pench re-identification thresholds — a starting point for
 * DINOv2 cosine similarity, easy to tune via env (TIGER_MATCH_THRESHOLD /
 * TIGER_REVIEW_THRESHOLD) or by passing thresholds explicitly. Calibrate
 * on labeled camera-trap photos before any real deployment claim.
 */
import { cosineSimilarity } from "../similarity";
import { round2 } from "../util";
import type { GalleryMap } from "./gallery";

export interface MatchThresholds {
  match: number;
  review: number;
}

/**
 * Prototype defaults for DINOv2 similarity matching:
 *   >= 0.80 → confident match; 0.60–0.79 → possible match (review);
 *   < 0.60 → unknown / new individual.
 * Not scientifically validated — tune per deployment.
 */
export const DEFAULT_MATCH_THRESHOLDS: MatchThresholds = {
  match: 0.8,
  review: 0.6,
};

/** Read thresholds from env with sane fallbacks (TIGER_MATCH_THRESHOLD / TIGER_REVIEW_THRESHOLD). */
export function readMatchThresholds(
  env: Record<string, string | undefined> = process.env,
): MatchThresholds {
  const parse = (v: string | undefined, fallback: number): number => {
    if (v === undefined) return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    match: parse(env.TIGER_MATCH_THRESHOLD, DEFAULT_MATCH_THRESHOLDS.match),
    review: parse(env.TIGER_REVIEW_THRESHOLD, DEFAULT_MATCH_THRESHOLDS.review),
  };
}

export interface MatchDecision {
  /** Best-matching tiger, or null when the query is far from everyone. */
  tigerId: string | null;
  /** Cosine similarity of the best match (0–1, rounded). */
  confidence: number;
  /** True when the best match is below the confident-match band. */
  reviewRequired: boolean;
  /** All gallery scores, best first — useful for calibration/display. */
  ranked: { tigerId: string; score: number }[];
}

export function matchEmbedding(
  query: number[],
  gallery: GalleryMap,
  thresholds: MatchThresholds = readMatchThresholds(),
): MatchDecision {
  const ranked = [...gallery.entries()]
    .map(([tigerId, reference]) => ({
      tigerId,
      score: cosineSimilarity(query, reference),
    }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0] ?? null;
  const score = best ? round2(best.score) : 0;

  if (!best || score < thresholds.review) {
    return { tigerId: null, confidence: score, reviewRequired: false, ranked };
  }
  if (score >= thresholds.match) {
    return { tigerId: best.tigerId, confidence: score, reviewRequired: false, ranked };
  }
  return { tigerId: best.tigerId, confidence: score, reviewRequired: true, ranked };
}
