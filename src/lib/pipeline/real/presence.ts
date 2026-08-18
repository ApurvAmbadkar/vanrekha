/**
 * Tiger-presence verdict logic (pure, unit-tested).
 *
 * The 151-species ViT classifier emits diffuse softmax scores (a correct
 * tiger photo scores ~0.08–0.20), so an absolute threshold is the wrong
 * rule. Empirically (see probe results in the test file) the decisive
 * signal is *rank*: tiger photos put `panthera-tigris` at top-1 with a
 * healthy margin over the runner-up, while non-tiger photos (deer,
 * leopard, forest) score the tiger class at exactly 0.000.
 *
 * Rule:
 *   - tiger is top-1 AND score >= TIGER_FLOOR            → "tiger"
 *   - tiger in top-K with score >= POSSIBLE_FLOOR        → "possible"
 *   - otherwise                                          → "none"
 */

export const TIGER_CLASS = "panthera-tigris";

export interface Prediction {
  label: string;
  score: number;
}

export type PresenceVerdict = "tiger" | "possible" | "none";

export interface PresenceResult {
  verdict: PresenceVerdict;
  /** Raw softmax score of the tiger class (0–1). */
  tigerScore: number;
  /** Rank of the tiger class (1-based), or null when absent from top-K. */
  tigerRank: number | null;
  /** Margin over the best non-tiger class: tiger / runner-up (>=1). */
  margin: number | null;
  /** Full top-K predictions, best first. */
  top: Prediction[];
}

export interface PresenceThresholds {
  /** Tiger must be top-1 with at least this score to call "tiger". */
  tigerFloor: number;
  /** Tiger in top-K with at least this score to call "possible". */
  possibleFloor: number;
  /** How many predictions to consider for the "possible" band. */
  possibleTopK: number;
}

export const DEFAULT_PRESENCE_THRESHOLDS: PresenceThresholds = {
  tigerFloor: 0.03,
  possibleFloor: 0.02,
  possibleTopK: 3,
};

export function classifyTigerPresence(
  top: Prediction[],
  thresholds: PresenceThresholds = DEFAULT_PRESENCE_THRESHOLDS,
): PresenceResult {
  const tigerEntry = top.find((p) => p.label === TIGER_CLASS);
  const tigerScore = tigerEntry?.score ?? 0;
  const tigerRank = tigerEntry ? top.indexOf(tigerEntry) + 1 : null;

  const runnerUp = top.find((p) => p.label !== TIGER_CLASS);
  const margin = tigerScore > 0 && runnerUp ? tigerScore / Math.max(runnerUp.score, 1e-9) : null;

  let verdict: PresenceVerdict;
  if (tigerRank === 1 && tigerScore >= thresholds.tigerFloor) {
    verdict = "tiger";
  } else if (
    tigerRank !== null &&
    tigerRank <= thresholds.possibleTopK &&
    tigerScore >= thresholds.possibleFloor
  ) {
    verdict = "possible";
  } else {
    verdict = "none";
  }

  return { verdict, tigerScore, tigerRank, margin, top };
}
