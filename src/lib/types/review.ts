/**
 * Persistent human-review decision records (P1 audit trail).
 *
 * Every review action appends ONE ReviewRecord capturing the complete
 * decision history: what the AI originally predicted, what the human
 * decided, who decided it and when. The original AI prediction is NEVER
 * overwritten — it is snapshotted here at review time and preserved on
 * the observation (`aiBestMatch`) regardless of the human's choice.
 */

/** The five possible human decisions on a review-flagged observation. */
export type HumanReviewAction =
  | "CONFIRM" // agree with the AI's tentative match
  | "ASSIGN_DIFFERENT_TIGER" // the AI's match is wrong; a known tiger is correct
  | "MARK_NEW_INDIVIDUAL" // a real tiger not present in the gallery
  | "NOT_A_TIGER" // the model was wrong — the animal is not a tiger
  | "DISMISS"; // no action needed; leave the queue without changing identity

/** Readable outcome of the review (mirrors the action). */
export type ReviewFinalStatus =
  | "confirmed"
  | "reassigned"
  | "new_individual"
  | "not_a_tiger"
  | "dismissed";

export interface ReviewRecord {
  id: string;
  /** The observation this decision applies to. */
  observationId: string;
  /** Detection id within the image, when the observation is per-box. */
  detectionId: string | null;
  /* -------- The AI's original prediction (never modified) -------- */
  /** AI best visual match at capture. */
  originalAiTigerId: string | null;
  /** DINOv2 visual similarity of that match (0–1), when identified. */
  originalAiSimilarity: number | null;
  /** Identification status at capture: confident/possible/unknown/unavailable. */
  originalAiStatus: string | null;
  /* -------- The human decision -------- */
  humanAction: HumanReviewAction;
  /** Tiger the human assigned (null for new individual / not a tiger). */
  humanSelectedTigerId: string | null;
  finalStatus: ReviewFinalStatus;
  /** ISO timestamp the decision was recorded. */
  reviewTimestamp: string;
  /** "demo-reviewer" in mock mode; real user id in Supabase mode. */
  reviewerId: string;
  /** Optional staff note attached to the decision. */
  reason: string | null;
}
