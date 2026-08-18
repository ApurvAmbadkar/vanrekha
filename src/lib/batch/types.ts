/**
 * Batch camera-trap processing — shared types.
 *
 * Both batch modes (deterministic demo simulation and real uploads)
 * produce the same shapes, so the results view renders them identically.
 * Demo results are always flagged `simulated: true` and the UI labels
 * them SIMULATED DEMONSTRATION DATA.
 */

export type BatchMode = "demo" | "real";

export type BatchStageName =
  | "ingest"
  | "quality"
  | "yolo"
  | "vit"
  | "crop"
  | "dino"
  | "observation"
  | "anomaly";

/** Per-detection outcome, mirroring the single-image identification states. */
export type DetectionStatus =
  | "confident"
  | "possible"
  | "unknown"
  | "rejected"
  | "unavailable"
  | "none";

export interface BatchDetection {
  /** Source image id (IMG-0421 / short content hash). */
  imageId: string;
  /** Tiger # within the image (1-based — supports multiple tigers/frame). */
  index: number;
  cameraId: string;
  stationName: string;
  /** ISO 8601 capture timestamp. */
  timestamp: string;
  /** Best-match tiger, or null for unknown individuals. */
  tigerId: string | null;
  /** This detection's OWN YOLO-World confidence (never a global max). */
  yoloConfidence: number;
  /** ViT species-verification score (ensemble path). */
  verificationConfidence: number | null;
  /** DINOv2 cosine similarity against the gallery (null when unavailable). */
  dinoSimilarity: number | null;
  status: DetectionStatus;
  /** Bounding box in image pixel coords (real mode only). */
  bbox?: { x1: number; y1: number; x2: number; y2: number } | null;
  /** Crop thumbnail data URL (real mode only). */
  thumbnail?: string | null;
  /** Wildlife-candidate species label (e.g. "chital (deer)") — set when
   *  the box was species-rejected but still sent for human review. */
  species?: string | null;
}

/** Logically consistent aggregate counts (demo constants are fixed). */
export interface BatchSummary {
  imagesProcessed: number;
  /** Rejected by the image-quality gate. */
  imagesFiltered: number;
  imagesAccepted: number;
  /** YOLO-World candidate boxes. */
  tigerCandidates: number;
  /** Candidate boxes the ViT species classifier rejected. */
  candidatesRejected: number;
  /** ViT-confirmed tiger boxes. */
  verifiedTigers: number;
  /** Confident DINOv2 gallery matches. */
  knownMatches: number;
  /** Similarity in the review band (0.60–0.79). */
  possibleMatches: number;
  /** Verified tigers below the review threshold (new individuals). */
  unknownIndividuals: number;
  /** Alerts raised by the anomaly engine (real) / simulated (demo). */
  alerts: number;
  /** Cases that land in the human review queue. */
  reviewRequired: number;
  /** Non-blank frames with wildlife but no tiger (live run counters). */
  otherWildlife?: number;
  /** Frames containing a person — privacy-quarantined, never observations. */
  humanDetected?: number;
  /** Images that completed without error. */
  successes: number;
  /** Images that failed and did not stop the batch. */
  failures: number;
}

export interface BatchError {
  imageId: string;
  message: string;
}

export interface BatchRunResult {
  mode: BatchMode;
  batchId: string;
  startedAt: string;
  completedAt: string;
  summary: BatchSummary;
  detections: BatchDetection[];
  /** Per-image failures (a failing image never stops the batch). */
  errors: BatchError[];
  /** Image ids already processed in a previous run (deduped). */
  duplicates: string[];
  /** True for demo mode — the UI must label this SIMULATED. */
  simulated: boolean;
  /** Observations actually written to the store (real mode). */
  observationsCreated: number;
  /** Alerts actually raised in the existing alert system (real mode). */
  alertsCreated: number;
}

export interface BatchRunRecord {
  batchId: string;
  mode: BatchMode;
  /** Human label, e.g. "Pench demo dataset" or "24 uploaded images". */
  label: string;
  startedAt: string;
  images: number;
  detections: number;
  alerts: number;
  status: "completed" | "failed" | "running";
  simulated: boolean;
}

/** One image processed in real mode (returned per image, batch continues). */
export interface BatchImageResult {
  /** Short content hash — the batch's stable image id. */
  imageId: string;
  fileName: string;
  /** ISO timestamp the image was analyzed. */
  analyzedAt: string;
  /** True when the bytes were already processed (dedup). */
  duplicate: boolean;
  /** True when the result came from the persistent processed-image store. */
  cached?: boolean;
  /** Per-image failure message (batch continues on error). */
  error?: string;
  verdict: "tiger" | "no_tiger" | "quality_filtered";
  qualityUsable: boolean;
  /** Count of ViT-verified tiger boxes. */
  tigerCount: number;
  /**
   * Tiger presence confidence (0–1) — the strongest verified box on the
   * ensemble path, or the classifier's tiger score on the fallback path.
   */
  tigerScore?: number;
  /** Summary of each box (own confidence + verification). */
  detections: {
    index: number;
    confidence: number;
    verificationStatus: "tiger" | "rejected";
    verificationLabel: string;
    verificationConfidence: number;
  }[];
  /** DINOv2 identification, when the ensemble path produced crops. */
  identification?: {
    bestMatch: string | null;
    similarity: number;
    status: "confident" | "possible" | "unknown" | "unavailable";
  };
  /** Outcome for the review flow (confident → assigned; else review). */
  outcomeStatus: DetectionStatus;
  /**
   * True when the frame contained a person and was quarantined for
   * privacy (no observation created — never wildlife data).
   */
  privacyQuarantined?: boolean;
  /** Thumbnail of the first verified crop, for the results list. */
  thumbnail?: string | null;
  /** Set when an observation was created for this image. */
  observationId?: string;
  alertsCreated: number;
}
