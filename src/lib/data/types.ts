import type {
  Alert,
  AlertStatus,
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
import type { ReviewRecord } from "@/lib/types/review";

/**
 * Repository interfaces — the app's only way to touch data.
 *
 * The mock implementation (src/lib/data/mock) backs the hackathon demo.
 * When Supabase is wired in later, a SupabaseDataStore implementing these
 * same interfaces replaces it with zero changes to UI or pipeline code.
 */

export interface ObservationFilter {
  tigerId?: string;
  cameraId?: string;
  species?: Observation["species"];
  from?: string;
  to?: string;
}

export interface AlertFilter {
  tigerId?: string;
  status?: AlertStatus;
  type?: Alert["type"];
}

export interface TigerRepository {
  list(): Promise<Tiger[]>;
  getById(id: string): Promise<Tiger | null>;
  upsert(tiger: Tiger): Promise<Tiger>;
}

export interface CameraStationRepository {
  list(): Promise<CameraStation[]>;
  getById(id: string): Promise<CameraStation | null>;
  upsert(station: CameraStation): Promise<CameraStation>;
}

export interface ObservationRepository {
  list(filter?: ObservationFilter): Promise<Observation[]>;
  create(observation: Observation): Promise<Observation>;
  update(id: string, patch: Partial<Observation>): Promise<Observation>;
}

export interface AlertRepository {
  list(filter?: AlertFilter): Promise<Alert[]>;
  create(alert: Alert): Promise<Alert>;
  /** Partial update (status transitions, history, review fields). */
  update(id: string, patch: Partial<Alert>): Promise<Alert>;
  updateStatus(id: string, status: AlertStatus): Promise<Alert>;
}

/**
 * One row per processed IMAGE (not per detection): the sha-256 content
 * hash is the unique key, so re-uploading identical bytes returns the
 * cached pipeline result instead of re-running YOLO/ViT/DINOv2.
 */
export interface ProcessedImage {
  /** sha-256 hex of the image bytes — the dedup key. */
  imageHash: string;
  /** Camera station, when known at analysis time (batch); set later for /analyze. */
  cameraStationId: string | null;
  /**
   * ISO CAPTURE timestamp — when the frame was taken, from the best
   * available source (EXIF → capture-name → folder → manual). Distinct
   * from {@link processedAt}, which is when the pipeline ran.
   */
  captureTimestamp: string;
  /** ISO timestamp the pipeline ran (processing time — separate from capture). */
  processedAt?: string;
  /** Original file name (provenance, never the only record). */
  fileName?: string;
  /**
   * Relative path of the persisted bytes under the images root
   * (e.g. "IMG-ABC123….jpg"), when the source image was stored. The
   * review screen reopens the original from this path.
   */
  storagePath?: string | null;
  /** Batch run id that produced this record, when processed in a batch. */
  runId?: string;
  processingStatus: "processed";
  /** JSON-serializable pipeline output (re-hydrated on repeat uploads). */
  result: unknown;
}

export interface ProcessedImageRepository {
  /** Cached analysis for these exact bytes, or null when never processed. */
  getByHash(imageHash: string): Promise<ProcessedImage | null>;
  /**
   * Record a processed image. First-wins: if the hash already exists the
   * existing record is returned unchanged (never overwritten).
   */
  create(record: ProcessedImage): Promise<ProcessedImage>;
  /** Attach the camera station once the user picks it at save time. */
  updateStation(imageHash: string, cameraStationId: string): Promise<ProcessedImage | null>;
}

export interface ReviewFilter {
  observationId?: string;
}

/**
 * Persisted status of a REAL batch processing run.
 *
 * Written at start, updated per completed image, finalised on
 * completion — so a crashed / interrupted run survives a server restart
 * and the UI can offer to resume from the recorded position. Demo runs
 * stay in the in-memory history (src/lib/batch/history.ts); this store
 * records only real processing.
 */
export type BatchRunStatus = "running" | "completed" | "failed";

export interface BatchRunRecord {
  /** Stable id the client generates at start (survives restart). */
  batchId: string;
  mode: "real";
  /** Human label, e.g. "raw-sample — 104 images". */
  label: string;
  startedAt: string;
  /** Last write (progress tick / completion). */
  updatedAt: string;
  status: BatchRunStatus;
  imagesTotal: number;
  /** Images whose processing finished (success or error). */
  imagesDone: number;
  imagesSucceeded: number;
  /** Images that failed — a failed image never stops the run. */
  imagesFailed: number;
  /** Bytes already processed in a previous run (persistent dedup). */
  imagesDeduped: number;
  /** Tiger detections recorded (verified + review-flagged). */
  detections: number;
  /** Observations actually written to the store. */
  observationsCreated: number;
  alerts: number;
  /** Per-image failures, newest first (capped for the UI). */
  errors: Array<{ imageId: string; fileName: string; message: string }>;
}

export interface BatchRunRepository {
  get(batchId: string): Promise<BatchRunRecord | null>;
  create(record: BatchRunRecord): Promise<BatchRunRecord>;
  /** Partial update (progress ticks + completion). Returns the merged row. */
  update(
    batchId: string,
    patch: Partial<BatchRunRecord>,
  ): Promise<BatchRunRecord | null>;
  list(): Promise<BatchRunRecord[]>;
}

/**
 * Append-only human-review decision log (P1 audit trail). One record per
 * decision — re-reviewing an observation appends, never overwrites, so
 * the complete history survives.
 */
export interface ReviewRepository {
  list(filter?: ReviewFilter): Promise<ReviewRecord[]>;
  create(record: ReviewRecord): Promise<ReviewRecord>;
}

export interface DataStore {
  tigers: TigerRepository;
  cameraStations: CameraStationRepository;
  observations: ObservationRepository;
  alerts: AlertRepository;
  processedImages: ProcessedImageRepository;
  reviews: ReviewRepository;
  /** Persisted REAL batch-run status (progress + resumability). */
  batchRuns: BatchRunRepository;
}
