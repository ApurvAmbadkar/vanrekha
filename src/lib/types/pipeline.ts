/**
 * Types describing the AI processing pipeline.
 *
 * The pipeline turns raw camera-trap images into observations, tiger
 * identifications and alerts. Stage *interfaces* are defined here so
 * real models (YOLO detection, embedding-based identification) can be
 * swapped in without touching the rest of the app.
 */

export type ProcessingStage =
  | "ingestion"
  | "filtering"
  | "detection"
  | "identification"
  | "tracking"
  | "anomaly";

export interface ProcessingRunStats {
  total: number;
  blank: number;
  animals: number;
  tigers: number;
  matchedIndividuals: number;
  newIndividuals: number;
  lowConfidence: number;
}

export interface ProcessingRun {
  id: string;
  /** ISO 8601 start time. */
  startedAt: string;
  /** ISO 8601 end time, absent while running. */
  finishedAt?: string;
  status: "running" | "completed" | "failed";
  /** Current/last stage the run was executing. */
  stage: ProcessingStage;
  stats: ProcessingRunStats;
}

/**
 * An image entering the pipeline, before any analysis.
 */
export interface CameraImage {
  id: string;
  /** Original path/URL of the image file. */
  path: string;
  cameraId: string;
  /** ISO 8601 capture timestamp (from EXIF or filename). */
  timestamp: string;
}

/** Result of the blank/empty filtering stage. */
export interface FilterResult {
  imageId: string;
  blank: boolean;
  blankConfidence: number;
  /** Where the image ended up: kept or moved to quarantine. */
  disposition: "keep" | "quarantine";
}

/** Result of the animal/tiger detection stage. */
export interface DetectionResult {
  imageId: string;
  species: "tiger" | "leopard" | "deer" | "other" | "none";
  confidence: number;
  /** Bounding box of the detected animal (image pixel coords). */
  bbox?: { x: number; y: number; width: number; height: number };
}

/** Result of the individual-identification stage. */
export interface IdentificationResult {
  imageId: string;
  /** Matched tiger ID, or null if this is a new individual. */
  tigerId: string | null;
  /** Newly assigned ID when the identifier itself creates individuals. */
  newTigerId?: string;
  confidence: number;
  /** True when no confident match was found and human review is needed. */
  reviewRequired: boolean;
  /**
   * Embedding used for the match — persisted for new individuals so the
   * similarity search can match them in later batches.
   */
  embedding?: number[];
}
