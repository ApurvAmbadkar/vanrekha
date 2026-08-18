/**
 * Real tiger-detection + identification pipeline (orchestration layer).
 *
 * The heavy inference is split across two runtimes, both real:
 *   - Python sidecar (tiger_detector.py): image quality → YOLO-World
 *     detection → per-box ViT verification → padded tiger crops
 *   - This module + embedder/match: DINOv2 on the CROP → gallery matching
 *     → identification status
 *
 * Everything here is pure and unit-testable; the server action
 * (src/app/actions.ts) wires the two halves together.
 */

import type { Observation } from "@/lib/types";
import { storedImageUrl } from "@/lib/batch/image-store";

/* ------------------------------------------------------------------ */
/* Detection candidates (as produced by the Python sidecar)            */
/* ------------------------------------------------------------------ */

export interface CropBBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface VerificationResult {
  /** "tiger" when the ViT species classifier confirms panthera-tigris. */
  status: "tiger" | "rejected";
  /** Confidence of the verification model's top prediction. */
  confidence: number;
  topLabel: string;
  topScore: number;
}

export interface DetectionCandidate {
  bbox: CropBBox;
  /** This box's OWN YOLO-World confidence (never a global max). */
  confidence: number;
  verification: VerificationResult;
  /** Padded crop of the detected tiger (data URL), for DINOv2 + preview. */
  crop: string | null;
}

/* ------------------------------------------------------------------ */
/* Identification                                                      */
/* ------------------------------------------------------------------ */

export type IdentificationStatus =
  | "confident"
  | "possible"
  | "unknown"
  | "unavailable";

export interface IdentificationCandidate {
  tigerId: string;
  similarity: number;
}

export interface Identification {
  bestMatch: string | null;
  similarity: number;
  candidates: IdentificationCandidate[];
  status: IdentificationStatus;
  /** Human-readable note (e.g. gallery empty / embedder failure). */
  note?: string;
}

export interface IdentificationThresholds {
  match: number;
  review: number;
}

/**
 * Prototype thresholds for DINOv2 similarity matching.
 *
 * NOT scientifically validated Pench re-identification thresholds — a
 * starting point, kept easy to tune via env (TIGER_MATCH_THRESHOLD /
 * TIGER_REVIEW_THRESHOLD). Real deployment calibrates on labeled
 * camera-trap photos.
 */
export const DEFAULT_IDENTIFICATION_THRESHOLDS: IdentificationThresholds = {
  match: 0.8,
  review: 0.6,
};

export function readIdentificationThresholds(
  env: Record<string, string | undefined> = process.env,
): IdentificationThresholds {
  const parse = (v: string | undefined, fallback: number): number => {
    if (v === undefined) return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    match: parse(env.TIGER_MATCH_THRESHOLD, DEFAULT_IDENTIFICATION_THRESHOLDS.match),
    review: parse(env.TIGER_REVIEW_THRESHOLD, DEFAULT_IDENTIFICATION_THRESHOLDS.review),
  };
}

/**
 * Classify a ranked gallery match into the four identification states:
 *   >= match      → CONFIDENT MATCH
 *   [review, match) → POSSIBLE MATCH (human review)
 *   < review      → UNKNOWN INDIVIDUAL
 *   gallery empty / no ranked data → UNAVAILABLE
 */
export function classifyIdentification(input: {
  ranked: IdentificationCandidate[];
  thresholds?: IdentificationThresholds;
}): Identification {
  const thresholds = input.thresholds ?? DEFAULT_IDENTIFICATION_THRESHOLDS;
  const best = input.ranked[0] ?? null;

  if (!best) {
    return {
      bestMatch: null,
      similarity: 0,
      candidates: [],
      status: "unavailable",
      note: "Tiger gallery is empty — individual identification unavailable.",
    };
  }

  if (best.similarity >= thresholds.match) {
    return {
      bestMatch: best.tigerId,
      similarity: best.similarity,
      candidates: input.ranked,
      status: "confident",
    };
  }
  if (best.similarity >= thresholds.review) {
    return {
      bestMatch: best.tigerId,
      similarity: best.similarity,
      candidates: input.ranked,
      status: "possible",
      note: "Similarity below the confident-match threshold — human verification recommended.",
    };
  }
  return {
    bestMatch: null,
    similarity: best.similarity,
    candidates: input.ranked,
    status: "unknown",
    note: "No existing tiger exceeded the identification threshold.",
  };
}

/* ------------------------------------------------------------------ */
/* Per-detection identification (P0: independent for EVERY tiger)      */
/* ------------------------------------------------------------------ */

/**
 * Identify EVERY verified crop independently — the heart of multi-tiger
 * support. One image with three tigers must return three identifications
 * (T-001, T-003, UNKNOWN…), never one global best for the whole frame.
 * `rank` is injected so tests can supply deterministic gallery matches.
 */
export function identifyPerDetection(
  crops: Array<{ crop: string; confidence: number }>,
  rank: (crop: string) => IdentificationCandidate[],
  thresholds?: IdentificationThresholds,
): Identification[] {
  return crops.map((c) =>
    classifyIdentification({ ranked: rank(c.crop), thresholds }),
  );
}

/** The strongest identification among per-detection results (UI banner). */
export function bestIdentification(
  identifications: Identification[],
): Identification | null {
  return identifications.reduce<Identification | null>(
    (best, id) => (best === null || id.similarity > best.similarity ? id : best),
    null,
  );
}

/* ------------------------------------------------------------------ */
/* Final review state                                                  */
/* ------------------------------------------------------------------ */

export type FinalReviewState =
  | "confident"
  | "review"
  | "not_a_tiger"
  | "no_tiger"
  | "quality_filtered";

/**
 * Derive the single UI-facing decision from the pipeline stages.
 * Anything uncertain → review; a rejected-but-detected box → not a tiger;
 * quality gate failure short-circuits everything.
 */
export function deriveFinalReviewState(input: {
  qualityUsable: boolean;
  verifiedTigers: DetectionCandidate[];
  /** Best identification among verified tigers, if any. */
  identification: Identification | null;
}): FinalReviewState {
  if (!input.qualityUsable) return "quality_filtered";
  if (input.verifiedTigers.length === 0) return "no_tiger";
  if (!input.identification) return "review";
  switch (input.identification.status) {
    case "confident":
      return "confident";
    case "possible":
      return "review";
    case "unknown":
      return "review";
    case "unavailable":
      return "review";
  }
}

/* ------------------------------------------------------------------ */
/* Observation building + duplicate prevention                         */
/* ------------------------------------------------------------------ */

export interface ObservationDraft {
  cameraId: string;
  tigerId: string | null;
  /** ISO capture/analysis timestamp. */
  timestamp: string;
  latitude: number;
  longitude: number;
  /** Detection confidence (YOLO). */
  detectionConfidence: number;
  /** Identification similarity (DINOv2), when known. */
  identificationSimilarity?: number;
  /** The model's best visual match at capture (preserved through review). */
  aiBestMatch?: string | null;
  /** Identification status at capture (snapshotted into the review trail). */
  aiStatus?: IdentificationStatus;
  /** Source image reference (file name) — used for dedup. */
  imageRef?: string;
  /** sha-256 content hash of the source image (P1 content dedup). */
  imageHash?: string;
  /** Detection id within the image — traces the observation to its box. */
  detectionId?: string;
  /** Bounding box of this detection (pixels) — traceability to the box. */
  bbox?: { x1: number; y1: number; x2: number; y2: number };
  /**
   * Force human review even with an assigned tiger + similarity
   * (tentative/possible matches keep their best-match id but are never
   * auto-confirmed). Defaults to derived-from-identity behavior.
   */
  reviewRequired?: boolean;
}

/** One staff decision per detection when saving a multi-tiger frame. */
export interface DetectionSaveChoice {
  detectionId: string;
  /** Known tiger, or null → the detection goes to the review queue. */
  tigerId: string | null;
  /** THIS detection's YOLO confidence (never a global max). */
  tigerScore: number;
  /** Per-detection DINOv2 identification, when available. */
  identification?: Identification;
  bbox?: { x1: number; y1: number; x2: number; y2: number };
  /** Force human review even with an assigned tiger (tentative). */
  reviewRequired?: boolean;
}

/**
 * Plan one observation DRAFT per detection — three tigers in one frame
 * produce three drafts, each tracing back to its own detectionId + box.
 * Similarity is only kept when the saved identity matches the model's
 * best match (a human override never inherits the model's score), and
 * uncertain states are never auto-confirmed.
 */
export function planDetections(input: {
  cameraId: string;
  latitude: number;
  longitude: number;
  timestamp: string;
  imageRef: string;
  /** sha-256 content hash of the source image (P1 content dedup). */
  imageHash?: string;
  detections: DetectionSaveChoice[];
}): ObservationDraft[] {
  return input.detections.map((d) => {
    const similarity =
      d.tigerId !== null && d.identification?.bestMatch === d.tigerId
        ? d.identification.similarity
        : undefined;
    const needsReview =
      d.tigerId === null ||
      d.identification?.status === "possible" ||
      d.identification?.status === "unknown" ||
      d.identification?.status === "unavailable";
    return {
      cameraId: input.cameraId,
      tigerId: d.tigerId,
      timestamp: input.timestamp,
      latitude: input.latitude,
      longitude: input.longitude,
      detectionConfidence: d.tigerScore,
      ...(similarity !== undefined ? { identificationSimilarity: similarity } : {}),
      aiBestMatch: d.identification?.bestMatch ?? null,
      aiStatus: d.identification?.status,
      imageRef: input.imageRef,
      ...(input.imageHash !== undefined ? { imageHash: input.imageHash } : {}),
      detectionId: d.detectionId,
      ...(d.bbox !== undefined ? { bbox: d.bbox } : {}),
      ...(d.reviewRequired !== undefined
        ? { reviewRequired: d.reviewRequired }
        : { reviewRequired: needsReview }),
    };
  });
}

/** Build a store Observation from a pipeline result. */
export function buildObservation(draft: ObservationDraft): Observation {
  const unidentified =
    draft.tigerId === null || draft.identificationSimilarity === undefined;
  const reviewRequired = draft.reviewRequired ?? unidentified;
  return {
    id: `OBS-REAL-${Date.now()}`,
    tigerId: draft.tigerId,
    cameraId: draft.cameraId,
    // The review screen reopens the ORIGINAL frame: prefer the stored
    // image URL (content-hash addressed) over the bare file name.
    imageUrl: draft.imageHash ? storedImageUrl(draft.imageHash) : draft.imageRef,
    ...(draft.imageHash !== undefined ? { imageHash: draft.imageHash } : {}),
    ...(draft.detectionId !== undefined ? { detectionId: draft.detectionId } : {}),
    ...(draft.bbox !== undefined ? { bbox: draft.bbox } : {}),
    timestamp: draft.timestamp,
    latitude: draft.latitude,
    longitude: draft.longitude,
    confidence: Math.min(1, Math.max(0, draft.detectionConfidence)),
    ...(draft.identificationSimilarity !== undefined
      ? { visualSimilarity: draft.identificationSimilarity }
      : {}),
    ...(draft.aiBestMatch !== undefined ? { aiBestMatch: draft.aiBestMatch } : {}),
    ...(draft.aiStatus !== undefined ? { aiStatus: draft.aiStatus } : {}),
    species: "tiger",
    // Confirmed identity → reviewed; uncertain → human review required.
    reviewed: !reviewRequired,
    reviewRequired,
  };
}

/**
 * Duplicate-prevention: the same image (same camera + assignment + box)
 * must not create a second observation when reprocessed. The image
 * identity is the sha-256 content hash when present (P1 — identical
 * bytes dedup even under a different file name); otherwise it falls back
 * to the source file reference (batch path). When the draft carries a
 * detectionId, dedup is per-box (two different tigers in one frame are
 * never collapsed). Returns an existing match, or null when this is a
 * genuinely new record.
 */
export function findDuplicateObservation(
  existing: Observation[],
  draft: ObservationDraft,
): Observation | null {
  if (draft.imageRef === undefined && draft.imageHash === undefined) return null;
  return (
    existing.find((o) => {
      if (o.cameraId !== draft.cameraId) return false;
      if (o.tigerId !== draft.tigerId) return false;
      if (draft.imageHash !== undefined) {
        // Content-hash identity: the same bytes at the same station with
        // the same assignment + box are one observation, regardless of
        // the file name the user happened to upload.
        if (o.imageHash !== draft.imageHash) return false;
      } else if (o.imageUrl !== draft.imageRef) {
        return false;
      }
      if (draft.detectionId !== undefined) return o.detectionId === draft.detectionId;
      return true;
    }) ?? null
  );
}
