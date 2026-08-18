import type {
  Alert,
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
import type { ReviewRecord } from "@/lib/types/review";
import type { ProcessedImage } from "@/lib/data/types";

/**
 * Supabase row shapes (snake_case columns from supabase/migrations/0001_init.sql)
 * and pure mappers to/from the camelCase domain types.
 *
 * These functions are deliberately pure and unit-tested — the store itself
 * is a thin async shell around them.
 */

export interface TigerRow {
  id: string;
  name: string;
  stripe_embedding: number[] | null;
  confidence: number;
  first_seen: string;
  last_seen: string;
  sex: Tiger["sex"];
  status: Tiger["status"];
  notes: string | null;
}

export interface StationRow {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  zone: string;
  status: CameraStation["status"];
  habitat: string | null;
  near_village: boolean;
}

export interface ProcessedImageRow {
  image_hash: string;
  camera_station_id: string | null;
  capture_timestamp: string;
  processing_status: ProcessedImage["processingStatus"];
  /** JSONB pipeline output (cached analysis result). */
  result: unknown;
}

/**
 * The processed_images table predates the persistence fields
 * (processedAt / fileName / storagePath / runId) and cannot be altered
 * without DDL. They travel inside the JSONB `result` blob as a small
 * `__meta` envelope so REAL image persistence survives the round-trip
 * on every backend — read side strips it, so the cached analysis the
 * app consumes is never polluted.
 */
interface ProcessedMeta {
  processedAt?: string;
  fileName?: string;
  storagePath?: string | null;
  runId?: string;
}

function metaOf(result: unknown): ProcessedMeta {
  if (typeof result === "object" && result !== null) {
    const m = (result as { __meta?: ProcessedMeta }).__meta;
    if (m && typeof m === "object") return m;
  }
  return {};
}

export function processedImageToRow(image: ProcessedImage): ProcessedImageRow {
  const meta: ProcessedMeta = {
    ...(image.processedAt !== undefined ? { processedAt: image.processedAt } : {}),
    ...(image.fileName !== undefined ? { fileName: image.fileName } : {}),
    ...(image.storagePath !== undefined ? { storagePath: image.storagePath } : {}),
    ...(image.runId !== undefined ? { runId: image.runId } : {}),
  };
  const hasMeta = Object.keys(meta).length > 0;
  return {
    image_hash: image.imageHash,
    camera_station_id: image.cameraStationId,
    capture_timestamp: image.captureTimestamp,
    processing_status: image.processingStatus,
    // Clone so the in-memory analysis object is never mutated.
    result: hasMeta
      ? { ...(image.result as object), __meta: meta }
      : image.result,
  };
}

export function rowToProcessedImage(row: ProcessedImageRow): ProcessedImage {
  const meta = metaOf(row.result);
  const result =
    typeof row.result === "object" && row.result !== null
      ? { ...(row.result as Record<string, unknown>) }
      : row.result;
  if (typeof result === "object" && result !== null) delete (result as { __meta?: unknown }).__meta;
  return {
    imageHash: row.image_hash,
    cameraStationId: row.camera_station_id,
    captureTimestamp: row.capture_timestamp,
    processingStatus: row.processing_status,
    result,
    ...(meta.processedAt !== undefined ? { processedAt: meta.processedAt } : {}),
    ...(meta.fileName !== undefined ? { fileName: meta.fileName } : {}),
    ...(meta.storagePath !== undefined ? { storagePath: meta.storagePath } : {}),
    ...(meta.runId !== undefined ? { runId: meta.runId } : {}),
  };
}

export interface ObservationRow {
  id: string;
  tiger_id: string | null;
  camera_id: string;
  image_url: string | null;
  /** sha-256 content hash of the source image (P1 dedup key). */
  image_hash: string | null;
  /** Detection id within the source image (multi-tiger traceability). */
  detection_id: string | null;
  /** Bounding box of this detection (pixels). */
  bbox: { x1: number; y1: number; x2: number; y2: number } | null;
  timestamp: string;
  latitude: number;
  longitude: number;
  confidence: number;
  visual_similarity: number | null;
  /** Model's best visual match at capture (preserved through review). */
  ai_best_match: string | null;
  /** Identification status at capture (snapshotted into the review trail). */
  ai_status: string | null;
  species: Observation["species"];
  reviewed: boolean;
  review_required: boolean;
  human_reviewed: boolean;
}

export interface ReviewRecordRow {
  id: string;
  observation_id: string;
  detection_id: string | null;
  original_ai_tiger_id: string | null;
  original_ai_similarity: number | null;
  original_ai_status: string | null;
  human_action: ReviewRecord["humanAction"];
  human_selected_tiger_id: string | null;
  final_status: ReviewRecord["finalStatus"];
  review_timestamp: string;
  reviewer_id: string;
  reason: string | null;
}

export interface AlertRow {
  id: string;
  tiger_id: string | null;
  type: Alert["type"];
  severity: Alert["severity"];
  description: string;
  timestamp: string;
  confidence: number;
  status: Alert["status"];
  related_observation_id: string | null;
  station_id: string | null;
  location_lat: number | null;
  location_lng: number | null;
  explanation: string | null;
  score: number | null;
  evidence: string[] | null;
  /** Numeric trigger detail (observed vs prototype threshold). */
  trigger: Alert["trigger"] | null;
  history: Alert["history"] | null;
}

function undefinedIfNull<T>(value: T | null): T | undefined {
  return value === null ? undefined : value;
}

export function tigerToRow(tiger: Tiger): TigerRow {
  return {
    id: tiger.id,
    name: tiger.name,
    stripe_embedding: tiger.stripeEmbedding ?? null,
    confidence: tiger.confidence,
    first_seen: tiger.firstSeen,
    last_seen: tiger.lastSeen,
    sex: tiger.sex,
    status: tiger.status,
    notes: tiger.notes ?? null,
  };
}

export function rowToTiger(row: TigerRow): Tiger {
  return {
    id: row.id,
    name: row.name,
    stripeEmbedding: undefinedIfNull(row.stripe_embedding),
    confidence: row.confidence,
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    sex: row.sex,
    status: row.status,
    notes: undefinedIfNull(row.notes),
  };
}

export function stationToRow(station: CameraStation): StationRow {
  return {
    id: station.id,
    name: station.name,
    latitude: station.latitude,
    longitude: station.longitude,
    zone: station.zone,
    status: station.status,
    habitat: station.habitat ?? null,
    near_village: station.nearVillage ?? false,
  };
}

export function rowToStation(row: StationRow): CameraStation {
  return {
    id: row.id,
    name: row.name,
    latitude: row.latitude,
    longitude: row.longitude,
    zone: row.zone,
    status: row.status,
    habitat: undefinedIfNull(row.habitat),
    nearVillage: row.near_village,
  };
}

export function observationToRow(observation: Observation): ObservationRow {
  return {
    id: observation.id,
    tiger_id: observation.tigerId,
    camera_id: observation.cameraId,
    image_url: observation.imageUrl ?? null,
    image_hash: observation.imageHash ?? null,
    detection_id: observation.detectionId ?? null,
    bbox: observation.bbox ?? null,
    timestamp: observation.timestamp,
    latitude: observation.latitude,
    longitude: observation.longitude,
    confidence: observation.confidence,
    visual_similarity: observation.visualSimilarity ?? null,
    ai_best_match: observation.aiBestMatch ?? null,
    ai_status: observation.aiStatus ?? null,
    species: observation.species,
    reviewed: observation.reviewed,
    review_required: observation.reviewRequired,
    human_reviewed: observation.humanReviewed ?? false,
  };
}

export function reviewRecordToRow(record: ReviewRecord): ReviewRecordRow {
  return {
    id: record.id,
    observation_id: record.observationId,
    detection_id: record.detectionId,
    original_ai_tiger_id: record.originalAiTigerId,
    original_ai_similarity: record.originalAiSimilarity,
    original_ai_status: record.originalAiStatus,
    human_action: record.humanAction,
    human_selected_tiger_id: record.humanSelectedTigerId,
    final_status: record.finalStatus,
    review_timestamp: record.reviewTimestamp,
    reviewer_id: record.reviewerId,
    reason: record.reason,
  };
}

export function rowToReviewRecord(row: ReviewRecordRow): ReviewRecord {
  return {
    id: row.id,
    observationId: row.observation_id,
    detectionId: row.detection_id,
    originalAiTigerId: row.original_ai_tiger_id,
    originalAiSimilarity: row.original_ai_similarity,
    originalAiStatus: row.original_ai_status,
    humanAction: row.human_action,
    humanSelectedTigerId: row.human_selected_tiger_id,
    finalStatus: row.final_status,
    reviewTimestamp: row.review_timestamp,
    reviewerId: row.reviewer_id,
    reason: row.reason,
  };
}

/**
 * Map only the fields present in a patch, so partial updates never
 * clobber untouched columns with null (mirrors the mock store's
 * Object.assign semantics).
 */
export function partialObservationToRow(
  patch: Partial<Observation>,
): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (patch.id !== undefined) row.id = patch.id;
  if (patch.tigerId !== undefined) row.tiger_id = patch.tigerId;
  if (patch.cameraId !== undefined) row.camera_id = patch.cameraId;
  if (patch.imageUrl !== undefined) row.image_url = patch.imageUrl ?? null;
  if (patch.imageHash !== undefined) row.image_hash = patch.imageHash ?? null;
  if (patch.detectionId !== undefined) row.detection_id = patch.detectionId ?? null;
  if (patch.bbox !== undefined) row.bbox = patch.bbox ?? null;
  if (patch.timestamp !== undefined) row.timestamp = patch.timestamp;
  if (patch.latitude !== undefined) row.latitude = patch.latitude;
  if (patch.longitude !== undefined) row.longitude = patch.longitude;
  if (patch.confidence !== undefined) row.confidence = patch.confidence;
  if (patch.visualSimilarity !== undefined) {
    row.visual_similarity = patch.visualSimilarity ?? null;
  }
  if (patch.aiBestMatch !== undefined) row.ai_best_match = patch.aiBestMatch ?? null;
  if (patch.aiStatus !== undefined) row.ai_status = patch.aiStatus ?? null;
  if (patch.species !== undefined) row.species = patch.species;
  if (patch.reviewed !== undefined) row.reviewed = patch.reviewed;
  if (patch.reviewRequired !== undefined) {
    row.review_required = patch.reviewRequired;
  }
  if (patch.humanReviewed !== undefined) row.human_reviewed = patch.humanReviewed;
  return row;
}

export function rowToObservation(row: ObservationRow): Observation {
  return {
    id: row.id,
    tigerId: row.tiger_id,
    cameraId: row.camera_id,
    imageUrl: undefinedIfNull(row.image_url),
    imageHash: undefinedIfNull(row.image_hash),
    detectionId: undefinedIfNull(row.detection_id),
    bbox: undefinedIfNull(row.bbox),
    timestamp: row.timestamp,
    latitude: row.latitude,
    longitude: row.longitude,
    confidence: row.confidence,
    visualSimilarity: undefinedIfNull(row.visual_similarity),
    aiBestMatch: undefinedIfNull(row.ai_best_match),
    aiStatus: undefinedIfNull(row.ai_status) as Observation["aiStatus"],
    species: row.species,
    reviewed: row.reviewed,
    reviewRequired: row.review_required,
    humanReviewed: row.human_reviewed ? true : undefined,
  };
}

export function alertToRow(alert: Alert): AlertRow {
  return {
    id: alert.id,
    tiger_id: alert.tigerId,
    type: alert.type,
    severity: alert.severity,
    description: alert.description,
    timestamp: alert.timestamp,
    confidence: alert.confidence,
    status: alert.status,
    related_observation_id: alert.relatedObservationId ?? null,
    station_id: alert.stationId ?? null,
    location_lat: alert.location?.latitude ?? null,
    location_lng: alert.location?.longitude ?? null,
    explanation: alert.explanation ?? null,
    score: alert.score ?? null,
    evidence: alert.evidence ?? null,
    trigger: alert.trigger ?? null,
    history: alert.history ?? null,
  };
}

/** Partial update — never clobbers untouched columns with null. */
export function partialAlertToRow(patch: Partial<Alert>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.severity !== undefined) row.severity = patch.severity;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.confidence !== undefined) row.confidence = patch.confidence;
  if (patch.explanation !== undefined) row.explanation = patch.explanation ?? null;
  if (patch.score !== undefined) row.score = patch.score ?? null;
  if (patch.evidence !== undefined) row.evidence = patch.evidence ?? null;
  if (patch.trigger !== undefined) row.trigger = patch.trigger ?? null;
  if (patch.history !== undefined) row.history = patch.history ?? null;
  return row;
}

export function rowToAlert(row: AlertRow): Alert {
  return {
    id: row.id,
    tigerId: row.tiger_id,
    type: row.type,
    severity: row.severity,
    description: row.description,
    timestamp: row.timestamp,
    confidence: row.confidence,
    status: row.status,
    relatedObservationId: undefinedIfNull(row.related_observation_id),
    stationId: undefinedIfNull(row.station_id),
    location:
      row.location_lat !== null && row.location_lng !== null
        ? { latitude: row.location_lat, longitude: row.location_lng }
        : undefined,
    explanation: undefinedIfNull(row.explanation),
    score: undefinedIfNull(row.score),
    evidence: undefinedIfNull(row.evidence),
    trigger: undefinedIfNull(row.trigger),
    history: undefinedIfNull(row.history),
  };
}
