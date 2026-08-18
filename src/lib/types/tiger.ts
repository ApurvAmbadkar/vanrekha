/**
 * A known individual tiger, identified by its stripe pattern.
 *
 * In the mock phase, `stripeEmbedding` is a stand-in for the real
 * embedding vector produced by the identification model (Part 5/6).
 */
export interface Tiger {
  /** Human-readable ID, e.g. "T-001". */
  id: string;
  /** Display name, e.g. "T-001". */
  name: string;
  /** Stripe-pattern embedding — placeholder for real model output. */
  stripeEmbedding?: number[];
  /** Average DINOv2 visual similarity (0–1) across observations — a
   *  prototype matching score, not identification accuracy/probability. */
  confidence: number;
  /** ISO 8601 timestamp of first confirmed sighting. */
  firstSeen: string;
  /** ISO 8601 timestamp of most recent confirmed sighting. */
  lastSeen: string;
  sex: "male" | "female" | "unknown";
  status: "active" | "inactive" | "unknown";
  /** Free-form notes for forest staff. */
  notes?: string;
  /**
   * sha-256 of the reference image this individual was enrolled from
   * (the human-confirmed frame) — traceable back to the raw capture.
   */
  referenceImageHash?: string;
  /** Browser URL of the reference image (stored originals only). */
  referenceImageUrl?: string;
  /**
   * True when this individual was enrolled by a HUMAN reviewer (review
   * queue "Create new individual") rather than auto-enrolled by the
   * pipeline. Set only at enrollment time.
   */
  humanEnrolled?: boolean;
}

export type TigerStatus = Tiger["status"];
