/**
 * A single camera-trap capture that survived filtering and contains an animal.
 *
 * One observation = one image, one detected animal, linked to a station
 * and (if a tiger) to an individual.
 */
export interface Observation {
  id: string;
  /** Tiger ID, or null if the animal is not a tiger. */
  tigerId: string | null;
  cameraId: string;
  /** URL/path to the captured image. */
  imageUrl?: string;
  /** sha-256 content hash of the source image (dedup + traceability). */
  imageHash?: string;
  /**
   * Detection id WITHIN the source image — one observation per detected
   * tiger, so multi-tiger frames trace each record back to its own box.
   */
  detectionId?: string;
  /** Bounding box of this detection in the source image (pixels). */
  bbox?: { x1: number; y1: number; x2: number; y2: number };
  /** ISO 8601 capture timestamp. */
  timestamp: string;
  /** Coordinates inherited from the camera station. */
  latitude: number;
  longitude: number;
  /** Detection confidence (0–1) from the vision stage. */
  confidence: number;
  /**
   * DINOv2 visual similarity (0–1) to the best gallery match. This is a
   * PROTOTYPE matching score — never identification accuracy or
   * probability. When low, the observation is flagged for human review
   * instead of being silently assigned.
   */
  visualSimilarity?: number;
  /**
   * The model's best visual match at capture time (DINOv2 gallery match),
   * preserved even after a human reviews/reassigns the observation — the
   * AI prediction is never overwritten by the human decision.
   */
  aiBestMatch?: string | null;
  /**
   * The identification status the pipeline derived at capture
   * (confident / possible / unknown / unavailable) — snapshotted into
   * the review audit trail when a human later reviews this observation.
   */
  aiStatus?: "confident" | "possible" | "unknown" | "unavailable";
  species: "tiger" | "leopard" | "deer" | "other" | "blank" | "unknown";
  /** True when a human has confirmed/reviewed this observation. */
  reviewed: boolean;
  /** True when visual similarity was too low to auto-assign. */
  reviewRequired: boolean;
  /**
   * True only when a HUMAN decision was recorded (review workflow).
   * Auto-confirmed captures have reviewed=true but no humanReviewed — this
   * distinguishes AI-only assignments from human-confirmed identities.
   */
  humanReviewed?: boolean;
}

export type Species = Observation["species"];
