/** Pipeline-wide configuration. Real model implementations can tune these. */

/** Embedding dimension used for stripe-pattern vectors. */
export const EMBEDDING_DIM = 64;

/**
 * Identification thresholds over cosine similarity (0–1):
 * - score >= MATCH_THRESHOLD       → confident match, auto-assign
 * - REVIEW <= score < MATCH        → tentative match, human review required
 * - score < REVIEW_THRESHOLD       → no match → new individual
 *
 * The real identifier (src/lib/pipeline/real/match.ts) carries its own
 * model-specific defaults; these document the decision bands.
 */
export const MATCH_THRESHOLD = 0.82;
export const REVIEW_THRESHOLD = 0.6;
