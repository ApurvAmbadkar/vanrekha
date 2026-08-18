"use server";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { createDefaultAnomalyEngine } from "@/lib/anomaly";
import { store } from "@/lib/data";
import type { ProcessedImage } from "@/lib/data/types";
import { withPersistence } from "@/lib/data/persist";
import { RealAnimalDetector, TIGER_CLASSIFIER_MODEL } from "@/lib/pipeline/real/animal-detector";
import { embedImage } from "@/lib/pipeline/real/embedder";
import { galleryToMap, loadGalleryFromFile, saveGalleryToFile } from "@/lib/pipeline/real/gallery";
import { applyEnrollment } from "@/lib/pipeline/real/enrollment";
import { matchEmbedding, readMatchThresholds } from "@/lib/pipeline/real/match";
import {
  personInfoFromSidecar,
  privacyDecision,
  unscreenedPrivacy,
  type PrivacyDecision,
} from "@/lib/pipeline/real/privacy";
import {
  bestIdentification,
  buildObservation,
  classifyIdentification,
  findDuplicateObservation,
  planDetections,
  type DetectionCandidate,
  type Identification,
  type ObservationDraft,
} from "@/lib/pipeline/real/pipeline";
import type { PresenceResult, PresenceVerdict } from "@/lib/pipeline/real/presence";
import { contentHash, imageIdFromHash, markProcessed } from "@/lib/batch/dedup";
import { loadImageBytes, saveImageBytes, storedImageUrl } from "@/lib/batch/image-store";
import {
  requestAnalyze,
  checkSidecarHealth,
  type SidecarAnalyzeResult,
} from "@/lib/pipeline/sidecar";
import type { AiServiceError } from "@/lib/pipeline/errors";
import { simulateDemoAnalysis } from "@/lib/pipeline/demo-sim";
import { applyReview, DEMO_REVIEWER } from "@/lib/review/apply-review";
import type { HumanReviewAction } from "@/lib/types/review";
import { runDemoBatch as runDemoBatchSimulation } from "@/lib/batch/demo";
import { runDemoBatch100 as runDemoBatch100Simulation } from "@/lib/batch/batch100";
import { listBatchRuns, recordBatchRun } from "@/lib/batch/history";
import { deriveBatchOutcome } from "@/lib/batch/processor";
import { logBatch } from "@/lib/batch/log";
import type { BatchRunRecord as PersistedBatchRun } from "@/lib/data/types";
import type {
  BatchImageResult,
  BatchRunRecord,
  BatchRunResult,
} from "@/lib/batch/types";
import { SAMPLE_PHOTOS } from "@/lib/detect/samples";
import type { AlertStatus } from "@/lib/types";
import { validateImageBuffer, validateImageFileMeta } from "@/lib/upload/validate";

/**
 * Shared entry-point helper: validate an uploaded File's metadata AND
 * contents, then return its bytes. Rejects unsupported / oversized /
 * corrupted files with a user-safe message BEFORE any AI service call,
 * and never leaks filesystem paths.
 */
async function readValidatedImage(file: File): Promise<Buffer> {
  const metaError = validateImageFileMeta({ name: file.name, type: file.type, size: file.size });
  if (metaError) throw new Error(metaError);
  const buffer = Buffer.from(await file.arrayBuffer());
  const content = validateImageBuffer(buffer);
  if (!content.ok) throw new Error(content.message);
  return buffer;
}

/**
 * Runs the anomaly engine over the current observation history.
 * Idempotent while alerts stay open (dedup by tiger + type + station).
 */
export async function runAnomalyDetection(): Promise<{ created: number }> {
  const created = await createDefaultAnomalyEngine(store).run();
  revalidatePath("/");
  revalidatePath("/alerts");
  return { created: created.length };
}

/** Bounding box from the YOLO ensemble (image pixel coordinates). */
export interface TigerBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  confidence: number;
}

/** Image-quality gate result (produced by the Python sidecar). */
export interface AnalysisQuality {
  usable: boolean;
  qualityScore: number;
  reason: string;
}

/**
 * Result of analyzing a real photo for tiger presence.
 */
export interface PhotoAnalysisResult extends PresenceResult {
  fileName: string;
  sizeBytes: number;
  analyzedAt: string;
  /** sha-256 content hash of the source image (P1 dedup key). */
  imageHash?: string;
  /** True when returned from the processed-image cache (YOLO/ViT/DINOv2 not re-run). */
  cached?: boolean;
  model: string;
  /** Which model answered: YOLO+ViT ensemble, ViT classifier, the
   *  deterministic DEMO simulation (never presented as real AI), or
   *  "unavailable" when every real model failed. */
  engine: "yolo-vit-ensemble" | "vit-classifier" | "demo" | "unavailable";
  /** Structured error when the real AI service failed (not a result). */
  aiError?: AiServiceError;
  /** True for deterministic demo-simulation output (labeled in the UI). */
  simulated?: boolean;
  /** Annotated image (data URL) with confirmed tiger boxes, when available. */
  annotatedDataUrl?: string;
  /** Confirmed tiger boxes from the YOLO ensemble. */
  boxes?: TigerBox[];
  tigerCount?: number;
  /** Image-quality gate result (ensemble path only). */
  quality?: AnalysisQuality;
  /** Per-box detections: bbox + own confidence + ViT verification + crop. */
  detections?: DetectionCandidate[];
  /**
   * DINOv2 individual identification across verified tiger crops — the
   * STRONGEST of the per-detection results (UI banner; batch module).
   */
  identification?: Identification;
  /**
   * Per-detection identifications, aligned with `detections` (null for
   * rejected boxes). P0: every verified tiger is identified independently.
   */
  identificationByDetection?: (Identification | null)[];
  /** Set when the YOLO sidecar was unreachable and the classifier ran instead. */
  fallbackNote?: string;
  /**
   * Human-privacy screening (P1): whether this frame was screened for
   * persons and quarantined. Quarantined frames are never enrolled or
   * published; unscreened frames say so explicitly.
   */
  privacy?: PrivacyDecision;
}

type YoloDetectResponse = SidecarAnalyzeResult;

/**
 * Try the YOLO + ViT ensemble sidecar with the hardened client. Returns
 * the structured result or a structured {@link AiServiceError} — never a
 * raw exception, never a silent empty result.
 */
async function tryYoloEnsemble(
  buffer: Buffer,
): Promise<
  | { ok: true; data: YoloDetectResponse }
  | { ok: false; error: AiServiceError }
> {
  return requestAnalyze(buffer);
}

/**
 * DINOv2 individual identification over the verified tiger crops the
 * sidecar returned — one identification PER CROP (P0). Pure best-effort:
 * any failure (model download, missing gallery, corrupt crop) degrades
 * every crop to "unavailable" with an honest note — never crashes.
 */
async function identifyDetections(
  crops: { crop: string; confidence: number }[],
): Promise<Identification[]> {
  const thresholds = readMatchThresholds();
  try {
    const galleryFile =
      process.env.GALLERY_FILE ?? join(process.cwd(), "data", "gallery.json");
    const gallery = galleryToMap(await loadGalleryFromFile(galleryFile));
    if (gallery.size === 0) {
      const note = "Tiger gallery is empty — individual identification unavailable.";
      return crops.map(() => ({
        bestMatch: null,
        similarity: 0,
        candidates: [],
        status: "unavailable" as const,
        note,
      }));
    }

    // Rank EVERY verified crop independently — a multi-tiger frame never
    // collapses to one global best; each box keeps its own match.
    const out: Identification[] = [];
    for (const { crop } of crops) {
      const { vector } = await embedImage(crop); // data URL → decoded in embedder
      const ranked = matchEmbedding(vector, gallery, thresholds).ranked.map(
        (r) => ({ tigerId: r.tigerId, similarity: r.score }),
      );
      out.push(classifyIdentification({ ranked, thresholds }));
    }
    return out;
  } catch (err) {
    const note = `Individual identification unavailable — ${err instanceof Error ? err.message : String(err)}`;
    return crops.map(() => ({
      bestMatch: null,
      similarity: 0,
      candidates: [],
      status: "unavailable" as const,
      note,
    }));
  }
}

/**
 * Analyze raw image bytes with the real pipeline (shared by /analyze and
 * the batch processor — one code path, never duplicated).
 *
 * Preferred: the YOLO-World + ViT ensemble sidecar — image quality check
 * → per-box detection → ViT verification → tiger crops, then DINOv2 on
 * each verified crop matched against the tiger gallery. If the sidecar
 * isn't running, it falls back to the real ViT 151-species classifier
 * (no boxes, no identification) and says so. No mock data anywhere.
 */
/**
 * Persist a finished analysis under its content hash (best-effort — a
 * store failure must never break analysis; the save actions surface the
 * honest "database unavailable" message instead).
 */
async function persistProcessed(
  imageHash: string,
  fileName: string,
  bytes: Buffer,
  result: PhotoAnalysisResult,
): Promise<void> {
  try {
    // Persist the ORIGINAL bytes (best-effort — review needs to reopen
    // the frame; a read-only disk never breaks analysis).
    const storagePath = await saveImageBytes(imageHash, bytes, fileName);
    await store.processedImages.create({
      imageHash,
      cameraStationId: null, // station is chosen later, at save time
      captureTimestamp: result.analyzedAt,
      processedAt: result.analyzedAt,
      fileName,
      storagePath,
      processingStatus: "processed",
      result,
    });
  } catch {
    // Non-fatal: dedup + persistence are best-effort here.
  }
}

export async function analyzeImageBuffer(
  buffer: Buffer,
  fileName: string,
): Promise<PhotoAnalysisResult> {
  const hash = contentHash(buffer);
  const base = {
    fileName,
    sizeBytes: buffer.byteLength,
    analyzedAt: new Date().toISOString(),
    imageHash: hash,
  };

  // P1 image dedup: identical bytes are processed once. If this exact
  // image was analyzed before, return the stored result instead of
  // re-running YOLO, ViT and DINOv2.
  let cached: ProcessedImage | null = null;
  try {
    cached = await store.processedImages.getByHash(hash);
  } catch {
    cached = null; // store unavailable → proceed with a fresh analysis
  }
  if (
    cached &&
    typeof cached.result === "object" &&
    cached.result !== null
  ) {
    return {
      ...(cached.result as PhotoAnalysisResult),
      fileName,
      imageHash: hash,
      cached: true,
    };
  }

  // Preferred: YOLO + ViT ensemble with bounding boxes, crops and
  // per-box detail (quality → detection → verification → identification).
  const attempt = await tryYoloEnsemble(buffer);
  if (attempt.ok) {
    const yolo = attempt.data;
    const quality = yolo.quality;
    const detections: DetectionCandidate[] = (yolo.detections ?? []).map(
      (d) => ({
        bbox: d.bbox,
        confidence: d.confidence,
        verification: d.verification,
        crop: d.crop,
      }),
    );
    const verified = detections.filter(
      (d) => d.verification.status === "tiger" && d.crop,
    );

    // Quality gate short-circuits everything; otherwise DINOv2 on the
    // verified crops → gallery match. EVERY verified crop is identified
    // independently (P0); the banner shows the strongest of the results.
    let identification: Identification | undefined;
    let identificationByDetection: (Identification | null)[] | undefined;
    if (quality?.usable && verified.length > 0) {
      const ids = await identifyDetections(
        verified.map((d) => ({ crop: d.crop as string, confidence: d.confidence })),
      );
      identification = bestIdentification(ids) ?? undefined;
      const idByDetection = new Map<DetectionCandidate, Identification>();
      verified.forEach((d, i) => idByDetection.set(d, ids[i]));
      identificationByDetection = detections.map((d) => idByDetection.get(d) ?? null);
    }

    const usable = quality?.usable !== false;
    const verdict: PresenceVerdict = !usable ? "none" : yolo.verdict === "tiger" ? "tiger" : "none";
    // Confidence of the strongest VERIFIED tiger (never a rejected box's).
    const tigerScore =
      verified.length > 0
        ? Math.max(...verified.map((d) => d.confidence))
        : (yolo.yolo_best ?? 0);

    const result: PhotoAnalysisResult = {
      ...base,
      engine: "yolo-vit-ensemble",
      model: yolo.model ?? "yolov8l-worldv2 + ViT 151-species",
      verdict,
      tigerScore,
      tigerRank: verdict === "tiger" ? 1 : null,
      margin: null,
      top: [],
      quality,
      detections,
      identification,
      identificationByDetection,
      annotatedDataUrl: yolo.annotated ?? undefined,
      boxes: yolo.boxes ?? [],
      tigerCount: yolo.count ?? 0,
      // Privacy guard: person-detection pass ran alongside the tiger pass.
      privacy: privacyDecision(personInfoFromSidecar(yolo)),
    };
    void persistProcessed(hash, fileName, buffer, result);
    return result;
  }

  // The ensemble failed — keep the structured error for the UI and fall
  // back to the real in-process ViT classifier (no boxes).
  const aiError = attempt.error;
  try {
    const detector = new RealAnimalDetector();
    const presence = await detector.analyze(buffer);
    const result: PhotoAnalysisResult = {
      ...base,
      ...presence,
      engine: "vit-classifier",
      model: TIGER_CLASSIFIER_MODEL,
      aiError,
      fallbackNote:
        `${aiError.code === "TIMEOUT" ? "YOLO service timed out" : "YOLO service unavailable"} — ` +
        "used the ViT classifier (no bounding boxes). " +
        `Start it with: .venv/bin/python scripts/tiger_detect_server.py`,
      // No person pass ran — the frame was NOT privacy-screened.
      privacy: unscreenedPrivacy(),
    };
    void persistProcessed(hash, fileName, buffer, result);
    return result;
  } catch {
    // Every real model failed — return a structured "unavailable" state
    // so the frontend renders AI SERVICE UNAVAILABLE with a Retry.
    return {
      ...base,
      engine: "unavailable",
      model: "unavailable",
      verdict: "none",
      tigerScore: 0,
      tigerRank: null,
      margin: null,
      top: [],
      // Fixed message — never include the raw exception (it can carry
      // filesystem paths / model-download URLs that must not reach users).
      aiError: {
        status: "error",
        stage: "detection",
        code: "AI_SERVICE_UNAVAILABLE",
        message:
          "Tiger detection service is unavailable — the real AI models could not be reached or loaded. Start the Python sidecar (.venv/bin/python scripts/tiger_detect_server.py) or use Demo simulation.",
      },
      privacy: unscreenedPrivacy(),
    };
  }
}

/**
 * Analyze a real photo for tiger presence (single-image /analyze page).
 * Shared inference lives in analyzeImageBuffer; this action only resolves
 * the source (sample id or uploaded file).
 */
export async function analyzePhoto(formData: FormData): Promise<PhotoAnalysisResult> {
  const sampleId = formData.get("sample");
  const file = formData.get("photo");

  if (typeof sampleId === "string") {
    const sample = SAMPLE_PHOTOS.find((s) => s.id === sampleId);
    if (!sample) throw new Error(`Unknown sample id: ${sampleId}`);
    // Wrapped so a missing/corrupt packaged sample never leaks the
    // absolute filesystem path into the error shown to the user.
    let buffer: Buffer;
    try {
      buffer = await readFile(join(process.cwd(), "data", "queries", sample.fileName));
    } catch {
      throw new Error("The sample image could not be read from the packaged dataset.");
    }
    const content = validateImageBuffer(buffer);
    if (!content.ok) throw new Error(`Sample image rejected — ${content.message}`);
    return analyzeImageBuffer(buffer, sample.fileName);
  }
  if (file instanceof File) {
    return analyzeImageBuffer(await readValidatedImage(file), file.name);
  }
  throw new Error("No photo provided — attach one or pick a sample");
}

/**
 * Persist a real /analyze detection into the observation store.
 *
 * The photo itself carries no station — staff pick where it was captured
 * (required, for coordinates + camera id). The DINOv2 identification is
 * pre-filled on the UI but identity is always a human decision: the save
 * passes the tiger the staff member confirmed (or null). Confirmed
 * identities extend the tiger's trail and feed the anomaly engine
 * immediately; unidentified ones land in the review queue.
 *
 * Duplicate-safe: the same image at the same station with the same
 * assignment creates at most one observation (no double-counting when a
 * photo is reprocessed).
 */
export async function recordDetection(input: {
  stationId: string;
  /** Known tiger, or null when staff can't identify the individual. */
  tigerId: string | null;
  /** Detection confidence (0–1) from the real model. */
  tigerScore: number;
  /** ISO timestamp the image was captured/analyzed. */
  analyzedAt: string;
  /** Original file name, for provenance + dedup. */
  fileName: string;
  /** sha-256 content hash of the source image (P1 content dedup). */
  imageHash?: string;
  /** DINOv2 identification result from the pipeline, when available. */
  identification?: Identification;
  /**
   * Force human review even with an assigned tiger (tentative/possible
   * matches keep their best-match id but are never auto-confirmed).
   */
  reviewRequired?: boolean;
  /**
   * Batch mode: skip the per-image anomaly-engine pass. A 100-image
   * batch runs the engine ONCE at the end (finishRealBatch) instead of
   * 100 times — same alerts, a fraction of the cost.
   */
  skipAnomaly?: boolean;
}): Promise<{
  observationId: string;
  alertsCreated: number;
  duplicate: boolean;
}> {
  const station = await withPersistence(() => store.cameraStations.getById(input.stationId));
  if (!station) throw new Error(`Unknown camera station: ${input.stationId}`);

  const tigerId = input.tigerId || null;
  // Only record a similarity when the saved identity matches the model's
  // best match — a human override of the model never inherits its score.
  const identificationSimilarity =
    tigerId !== null && input.identification?.bestMatch === tigerId
      ? input.identification.similarity
      : undefined;

  const draft: ObservationDraft = {
    cameraId: station.id,
    tigerId,
    timestamp: input.analyzedAt,
    latitude: station.latitude,
    longitude: station.longitude,
    detectionConfidence: input.tigerScore,
    ...(identificationSimilarity !== undefined
      ? { identificationSimilarity }
      : {}),
    aiBestMatch: input.identification?.bestMatch ?? null,
    aiStatus: input.identification?.status,
    imageRef: input.fileName,
    ...(input.imageHash !== undefined
      ? { imageHash: input.imageHash, imageUrl: storedImageUrl(input.imageHash) }
      : {}),
    ...(input.reviewRequired ? { reviewRequired: true } : {}),
  };

  // Duplicate prevention: reprocessing the same image (content hash) at
  // the same station with the same assignment must not create a second
  // observation.
  const existing = await withPersistence(() => store.observations.list());
  const duplicate = findDuplicateObservation(existing, draft);
  if (duplicate) {
    return { observationId: duplicate.id, alertsCreated: 0, duplicate: true };
  }

  const observation = buildObservation(draft);
  await withPersistence(() => store.observations.create(observation));

  // Refresh the individual's lastSeen so absence detection stays honest.
  const tigerToRefresh = tigerId;
  if (tigerToRefresh) {
    const tiger = await withPersistence(() => store.tigers.getById(tigerToRefresh));
    if (tiger && observation.timestamp > tiger.lastSeen) {
      await withPersistence(() =>
        store.tigers.upsert({ ...tiger, lastSeen: observation.timestamp }),
      );
    }
  }

  // Anomaly engine over the extended history: village-proximity,
  // new-station and range-shift alerts fire from real detections. The
  // batch path skips this per image and runs the engine once at the end.
  const alertsCreated = input.skipAnomaly
    ? 0
    : (
        await withPersistence(() => createDefaultAnomalyEngine(store).run())
      ).length;

  revalidatePath("/");
  revalidatePath("/tigers");
  revalidatePath("/alerts");
  revalidatePath("/review");
  return { observationId: observation.id, alertsCreated, duplicate: false };
}

/**
 * Persist a multi-tiger frame: ONE observation per detection (P0).
 *
 * Three verified tigers in one image → three observations, each tracing
 * back to its own detectionId + bounding box. Every detection keeps its
 * own YOLO confidence and its own DINOv2 identification. Staff decide
 * each identity independently; unidentified detections land in the
 * review queue (never auto-assigned to an existing tiger). Confirmed
 * identities extend their tiger's trail + feed the anomaly engine.
 *
 * Duplicate-safe per detection: reprocessing the same image + station +
 * box + assignment creates at most one observation.
 */
export async function recordDetections(input: {
  stationId: string;
  /** ISO timestamp the image was captured/analyzed. */
  analyzedAt: string;
  /** Original file name, for provenance + dedup. */
  fileName: string;
  /** sha-256 content hash of the source image (P1 content dedup). */
  imageHash?: string;
  detections: Array<{
    detectionId: string;
    tigerId: string | null;
    tigerScore: number;
    identification?: Identification;
    bbox?: { x1: number; y1: number; x2: number; y2: number };
    reviewRequired?: boolean;
  }>;
}): Promise<{
  saved: Array<{ detectionId: string; observationId: string; duplicate: boolean }>;
  alertsCreated: number;
}> {
  const station = await withPersistence(() => store.cameraStations.getById(input.stationId));
  if (!station) throw new Error(`Unknown camera station: ${input.stationId}`);

  const drafts = planDetections({
    cameraId: station.id,
    latitude: station.latitude,
    longitude: station.longitude,
    timestamp: input.analyzedAt,
    imageRef: input.fileName,
    ...(input.imageHash !== undefined
      ? { imageHash: input.imageHash, imageUrl: storedImageUrl(input.imageHash) }
      : {}),
    detections: input.detections,
  });

  const existing = await withPersistence(() => store.observations.list());
  const saved: Array<{ detectionId: string; observationId: string; duplicate: boolean }> = [];
  for (const draft of drafts) {
    const duplicate = findDuplicateObservation(existing, draft);
    if (duplicate) {
      saved.push({
        detectionId: draft.detectionId ?? "",
        observationId: duplicate.id,
        duplicate: true,
      });
      continue;
    }
    const observation = buildObservation(draft);
    await withPersistence(() => store.observations.create(observation));
    existing.push(observation);

    // Only confirmed individuals extend movement history — unknowns are
    // never assigned, so they never touch a tiger's trail.
    const tigerId = draft.tigerId;
    if (tigerId) {
      const tiger = await withPersistence(() => store.tigers.getById(tigerId));
      if (tiger && observation.timestamp > tiger.lastSeen) {
        await withPersistence(() =>
          store.tigers.upsert({ ...tiger, lastSeen: observation.timestamp }),
        );
      }
    }
    saved.push({
      detectionId: draft.detectionId ?? "",
      observationId: observation.id,
      duplicate: false,
    });
  }

  // Anomaly engine once over the extended history (not once per detection).
  const alertsCreated = (
    await withPersistence(() => createDefaultAnomalyEngine(store).run())
  ).length;

  revalidatePath("/");
  revalidatePath("/tigers");
  revalidatePath("/alerts");
  revalidatePath("/review");
  return { saved, alertsCreated };
}

/** Pre-flight check: is the Python detection sidecar reachable? */
export async function checkDetectService(): Promise<{
  online: boolean;
  ready: boolean;
  model: string | null;
}> {
  const health = await checkSidecarHealth();
  return { online: health.online, ready: health.ready, model: health.model };
}

/**
 * Deterministic DEMO analysis (no models). Identical bytes always
 * produce the identical simulated result; the UI labels it
 * SIMULATED DEMO RESULT and disables saving so a simulation can never
 * become a real observation.
 */
export async function analyzeDemoPhoto(
  formData: FormData,
): Promise<PhotoAnalysisResult> {
  const sampleId = formData.get("sample");
  const file = formData.get("photo");
  if (typeof sampleId === "string") {
    const sample = SAMPLE_PHOTOS.find((s) => s.id === sampleId);
    if (!sample) throw new Error(`Unknown sample id: ${sampleId}`);
    let buffer: Buffer;
    try {
      buffer = await readFile(join(process.cwd(), "data", "queries", sample.fileName));
    } catch {
      throw new Error("The sample image could not be read from the packaged dataset.");
    }
    return simulateDemoAnalysis(buffer, sample.fileName) as unknown as PhotoAnalysisResult;
  }
  if (file instanceof File) {
    return simulateDemoAnalysis(await readValidatedImage(file), file.name) as unknown as PhotoAnalysisResult;
  }
  throw new Error("No photo provided — attach one or pick a sample");
}

/**
 * One-shot health check across the AI stack — YOLO + ViT live in the
 * Python sidecar, DINOv2 runs in-process (transformers.js). Called once
 * per page view; never polled. Sidecar readiness reflects whether the
 * models have ACTUALLY loaded (the sidecar reports ready: false until
 * its first successful inference).
 */
export async function getAiServiceHealth(): Promise<{
  detection: { label: string; status: "operational" | "degraded" | "offline"; detail: string };
  verification: { label: string; status: "operational" | "degraded" | "offline"; detail: string };
  identification: { label: string; status: "operational" | "degraded" | "offline"; detail: string };
}> {
  const health = await checkSidecarHealth();
  const detection = health.online
    ? {
        label: "YOLO-World detection",
        status: "operational" as const,
        detail: health.ready
          ? `Ready · ${health.model ?? "yolov8l-worldv2"}`
          : "Sidecar up — models load on first analysis",
      }
    : {
        label: "YOLO-World detection",
        status: "offline" as const,
        detail: "Python inference service unreachable (127.0.0.1:8791)",
      };
  const verification = health.online
    ? {
        label: "ViT species verification",
        status: health.ready ? ("operational" as const) : ("degraded" as const),
        detail: health.ready
          ? "Ready · ViT 151-species classifier"
          : "Sidecar up — ViT loads on first analysis",
      }
    : {
        label: "ViT species verification",
        status: "offline" as const,
        detail: "Python inference service unreachable (127.0.0.1:8791)",
      };

  // DINOv2 readiness: the embedder pipeline loads once and stays cached.
  let identification: {
    label: string;
    status: "operational" | "degraded" | "offline";
    detail: string;
  };
  try {
    const { getEmbedderPipeline } = await import("@/lib/pipeline/real/embedder");
    await getEmbedderPipeline();
    identification = {
      label: "DINOv2 individual identification",
      status: "operational",
      detail: "Ready · dinov2-base (in-process)",
    };
  } catch (err) {
    identification = {
      label: "DINOv2 individual identification",
      status: err instanceof Error && /Failed to load/.test(err.message)
        ? "offline"
        : "degraded",
      detail: err instanceof Error ? err.message : "Embedder unavailable",
    };
  }
  return { detection, verification, identification };
}

/**
 * Run the deterministic demo batch (MODE A).
 * Pure simulation over the existing dataset — no external files, no
 * service, no store writes. Identical results every run.
 */
export async function runDemoBatch(): Promise<BatchRunResult> {
  const [stations, tigers] = await Promise.all([
    store.cameraStations.list(),
    store.tigers.list(),
  ]);
  const result = runDemoBatchSimulation({
    stations: stations.map((s) => ({ id: s.id, name: s.name, zone: s.zone })),
    tigers: tigers.map((t) => t.id),
  });
  recordBatchRun({
    batchId: result.batchId,
    mode: "demo",
    label: "Pench demo camera-trap dataset",
    startedAt: result.startedAt,
    images: result.summary.imagesProcessed,
    detections: result.summary.tigerCandidates,
    alerts: result.summary.alerts,
    status: "completed",
    simulated: true,
  });
  return result;
}

/**
 * Run the 100-frame demo batch — a concrete, reviewable camera-trap
 * batch (85 blank / 12 tiger / 3 wildlife) with real bundled photos
 * served through /frames/<file>. Every retained candidate frame lands in
 * the run's Verify detections double-check. Deterministic every run.
 */
export async function runDemoBatch100(): Promise<BatchRunResult> {
  const [stations, tigers] = await Promise.all([
    store.cameraStations.list(),
    store.tigers.list(),
  ]);
  const result = runDemoBatch100Simulation({
    stations: stations.map((s) => ({ id: s.id, name: s.name })),
    tigers: tigers.map((t) => t.id),
  });
  recordBatchRun({
    batchId: result.batchId,
    mode: "demo",
    label: "Pench 100-frame demo batch (verify detections)",
    startedAt: result.startedAt,
    images: result.summary.imagesProcessed,
    detections: result.summary.tigerCandidates,
    alerts: result.summary.alerts,
    status: "completed",
    simulated: true,
  });
  return result;
}

/**
 * Recent batch runs — the seeded/demo in-memory history PLUS persisted
 * REAL runs, newest first. Real runs are the authoritative record of
 * actual processing and survive restarts.
 */
export async function getBatchHistory(): Promise<BatchRunRecord[]> {
  const persisted = await store.batchRuns.list().catch(() => [] as PersistedBatchRun[]);
  const realRuns: BatchRunRecord[] = persisted.map((r) => ({
    batchId: r.batchId,
    mode: "real",
    label: r.label,
    startedAt: r.startedAt,
    images: r.imagesTotal,
    detections: r.detections,
    alerts: r.alerts,
    status: r.status === "failed" ? ("failed" as const) : r.status,
    simulated: false,
  }));
  return [...realRuns, ...listBatchRuns()].sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

/**
 * Begin a REAL batch run — records its persisted status so the run is
 * resumable after a restart. The server generates the batch id (kept
 * out of client components for purity + uniqueness).
 */
export async function startRealBatch(input: {
  label: string;
  imagesTotal: number;
}): Promise<{ batchId: string }> {
  const batchId =
    `REAL-${new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)}` +
    `-${Math.floor(Math.random() * 900 + 100)}`;
  const now = new Date().toISOString();
  await store.batchRuns.create({
    batchId,
    mode: "real",
    label: input.label,
    startedAt: now,
    updatedAt: now,
    status: "running",
    imagesTotal: input.imagesTotal,
    imagesDone: 0,
    imagesSucceeded: 0,
    imagesFailed: 0,
    imagesDeduped: 0,
    detections: 0,
    observationsCreated: 0,
    alerts: 0,
    errors: [],
  });
  logBatch(batchId, "info", `run started — ${input.imagesTotal} images (${input.label})`);
  return { batchId };
}

/**
 * Progress tick for a REAL run — the client sends the accumulated state
 * after each image, the server persists it. Safe to call from a resumed
 * run (idempotent — it merges, never resets).
 */
export async function updateRealBatchProgress(
  batchId: string,
  patch: Partial<
    Pick<
      PersistedBatchRun,
      | "imagesDone"
      | "imagesSucceeded"
      | "imagesFailed"
      | "imagesDeduped"
      | "detections"
      | "observationsCreated"
      | "errors"
    >
  >,
): Promise<{ ok: boolean }> {
  const next = await store.batchRuns.update(batchId, {
    ...patch,
    updatedAt: new Date().toISOString(),
  });
  if (!next) {
    logBatch(batchId, "warn", "progress tick for unknown run — ignored");
    return { ok: false };
  }
  if (patch.imagesDone !== undefined && patch.imagesDone % 10 === 0) {
    logBatch(
      batchId,
      "info",
      `progress ${patch.imagesDone}/${next.imagesTotal} · succeeded ${patch.imagesSucceeded} · failed ${patch.imagesFailed} · deduped ${patch.imagesDeduped}`,
    );
  }
  return { ok: true };
}

/**
 * Finish a REAL run: run the anomaly engine ONCE over the full extended
 * history, persist the final status, and record the alert count.
 */
export async function finishRealBatch(batchId: string): Promise<{
  ok: boolean;
  alertsCreated: number;
}> {
  const alertsCreated = (
    await withPersistence(() => createDefaultAnomalyEngine(store).run())
  ).length;
  await store.batchRuns.update(batchId, {
    status: "completed",
    alerts: alertsCreated,
    updatedAt: new Date().toISOString(),
  });
  logBatch(batchId, "info", `run completed — ${alertsCreated} alerts raised`);
  revalidatePath("/");
  revalidatePath("/tigers");
  revalidatePath("/alerts");
  revalidatePath("/review");
  revalidatePath("/batch");
  return { ok: true, alertsCreated };
}

/** Persisted REAL batch runs (for the resume UI). */
export async function getRealBatchRuns(): Promise<PersistedBatchRun[]> {
  return store.batchRuns.list().catch(() => [] as PersistedBatchRun[]);
}

/** Recent lines of a run's structured log (data/logs/batch-<id>.log). */
export async function getBatchLog(batchId: string): Promise<string> {
  try {
    return await readFile(
      join(process.cwd(), "data", "logs", `batch-${batchId}.log`),
      "utf8",
    );
  } catch {
    return ""; // no log file yet / read-only filesystem
  }
}

/**
 * Process ONE uploaded image through the real pipeline (MODE B).
 *
 * The client drives the batch image-by-image so progress is genuine; a
 * failing image returns an error entry and NEVER stops the batch.
 * Identical bytes are deduplicated via their content hash. Confident
 * matches assign the tiger; possible/unknown/unavailable detections are
 * stored reviewRequired so they surface in the existing /review queue.
 */
export async function processBatchImage(formData: FormData): Promise<BatchImageResult> {
  const file = formData.get("photo");
  const stationId = formData.get("stationId");
  // Capture time parsed from the file name on the client (best available
  // source short of EXIF) — kept separate from the processing time.
  const captureAtRaw = formData.get("captureAt");
  const captureAt =
    typeof captureAtRaw === "string" && captureAtRaw
      ? new Date(captureAtRaw).toISOString()
      : null;
  const batchIdRaw = formData.get("batchId");
  const batchId = typeof batchIdRaw === "string" && batchIdRaw ? batchIdRaw : undefined;
  if (!(file instanceof File)) {
    return {
      imageId: "",
      fileName: "unknown",
      analyzedAt: new Date().toISOString(),
      duplicate: false,
      error: "No image provided for this batch item",
      verdict: "no_tiger",
      qualityUsable: false,
      tigerCount: 0,
      detections: [],
      outcomeStatus: "none",
      alertsCreated: 0,
    };
  }
  if (typeof stationId !== "string" || !stationId) {
    throw new Error("Batch processing needs a camera station — pick one before starting.");
  }
  const station = await store.cameraStations.getById(stationId);
  if (!station) throw new Error(`Unknown camera station: ${stationId}`);

  // Metadata gate (extension + MIME + size) — reject before any read.
  const metaError = validateImageFileMeta({ name: file.name, type: file.type, size: file.size });
  if (metaError) {
    return {
      imageId: "",
      fileName: file.name,
      analyzedAt: new Date().toISOString(),
      duplicate: false,
      error: metaError,
      verdict: "no_tiger",
      qualityUsable: false,
      tigerCount: 0,
      detections: [],
      outcomeStatus: "none",
      alertsCreated: 0,
    };
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  // Content gate (magic bytes + dimensions) — reject corrupted or
  // oversized images before they reach the AI service.
  const content = validateImageBuffer(buffer);
  if (!content.ok) {
    return {
      imageId: "",
      fileName: file.name,
      analyzedAt: new Date().toISOString(),
      duplicate: false,
      error: content.message,
      verdict: "no_tiger",
      qualityUsable: false,
      tigerCount: 0,
      detections: [],
      outcomeStatus: "none",
      alertsCreated: 0,
    };
  }
  const hash = contentHash(buffer);
  const imageId = imageIdFromHash(hash);

  // PERSISTENT duplicate protection. The processed_images store (DB /
  // JSON-file backed) is the source of truth: identical bytes that were
  // fully processed in a PREVIOUS run — even a previous server process —
  // are skipped without re-running YOLO/ViT/DINOv2. analyzeImageBuffer
  // re-checks the store and returns the cached result when it exists.
  const stored = await store.processedImages.getByHash(hash).catch(() => null);
  if (stored) {
    logBatch("batch", "info", `dedup hit for ${imageId} (${file.name})`);
    return {
      imageId,
      fileName: file.name,
      analyzedAt: new Date().toISOString(),
      duplicate: true,
      cached: true,
      verdict: "no_tiger",
      qualityUsable: true,
      tigerCount: 0,
      detections: [],
      outcomeStatus: "none",
      alertsCreated: 0,
    };
  }
  // Intra-run fast guard (the store write is best-effort in /analyze —
  // this keeps a single run from double-analyzing identical bytes even
  // if the store row failed to persist).
  const priorId = markProcessed(hash, imageId);
  if (priorId) {
    return {
      imageId: priorId,
      fileName: file.name,
      analyzedAt: new Date().toISOString(),
      duplicate: true,
      verdict: "no_tiger",
      qualityUsable: true,
      tigerCount: 0,
      detections: [],
      outcomeStatus: "none",
      alertsCreated: 0,
    };
  }

  try {
    const analysis = await analyzeImageBuffer(buffer, file.name);
    // The store had the bytes after all (race / first-wins): the cached
    // result is returned and the image counts as already processed.
    if (analysis.cached) {
      logBatch("batch", "info", `cached result reused for ${imageId} (${file.name})`);
      return {
        imageId,
        fileName: file.name,
        analyzedAt: analysis.analyzedAt,
        duplicate: true,
        cached: true,
        verdict: "no_tiger",
        qualityUsable: true,
        tigerCount: 0,
        detections: [],
        outcomeStatus: "none",
        alertsCreated: 0,
      };
    }
    // Every real model failed → this image fails honestly (never a fake
    // observation), and the batch keeps going.
    if (analysis.engine === "unavailable") {
      return {
        imageId,
        fileName: file.name,
        analyzedAt: analysis.analyzedAt,
        duplicate: false,
        error:
          analysis.aiError?.message ?? "AI detection service unavailable.",
        verdict: "no_tiger" as const,
        qualityUsable: false,
        tigerCount: 0,
        detections: [],
        outcomeStatus: "none" as const,
        alertsCreated: 0,
      };
    }
    const outcome = deriveBatchOutcome(analysis);

    let observationId: string | undefined;
    let alertsCreated = 0;
    if (outcome.createObservation) {
      const saved = await recordDetection({
        stationId,
        tigerId: outcome.tigerId,
        tigerScore: analysis.tigerScore,
        // The observation timestamp is the CAPTURE time when parsed
        // (processing time is recorded separately on the image record).
        analyzedAt: captureAt ?? analysis.analyzedAt,
        fileName: file.name,
        imageHash: hash,
        identification: analysis.identification,
        reviewRequired: outcome.reviewRequired,
        // The batch runs the anomaly engine ONCE at the end (not per
        // image) — same alerts, 100× less work on a 100-image run.
        skipAnomaly: true,
      });
      observationId = saved.observationId;
      alertsCreated = saved.alertsCreated;
    }

    // Mark the image processed ONLY after its processing (analysis +
    // observation write) succeeded — a failure below leaves no dedup
    // row, so the image is honestly retried on resume. The ORIGINAL
    // bytes are persisted too, so the review screen can reopen the
    // frame. The row carries the station, which /analyze only knows at
    // save time (first-wins, so the explicit update below attaches it
    // to the cached row too).
    try {
      const storagePath = await saveImageBytes(hash, buffer, file.name);
      await store.processedImages.create({
        imageHash: hash,
        cameraStationId: stationId,
        captureTimestamp: captureAt ?? analysis.analyzedAt,
        processedAt: analysis.analyzedAt,
        fileName: file.name,
        storagePath,
        ...(batchId ? { runId: batchId } : {}),
        processingStatus: "processed",
        result: analysis,
      });
      await store.processedImages.updateStation(hash, stationId);
    } catch {
      // Non-fatal: best-effort persistence; the in-memory guard above
      // still protects the current run.
    }

    const verifiedCrop = (analysis.detections ?? []).find(
      (d) => d.verification.status === "tiger",
    )?.crop;

    return {
      imageId,
      fileName: file.name,
      analyzedAt: analysis.analyzedAt,
      duplicate: false,
      verdict: outcome.verdict,
      qualityUsable: outcome.qualityUsable,
      tigerCount: outcome.tigerCount,
      tigerScore: analysis.tigerScore,
      detections: (analysis.detections ?? []).map((d, i) => ({
        index: i + 1,
        confidence: d.confidence,
        verificationStatus: d.verification.status,
        verificationLabel: d.verification.topLabel,
        verificationConfidence: d.verification.confidence,
      })),
      identification: analysis.identification
        ? {
            bestMatch: analysis.identification.bestMatch,
            similarity: analysis.identification.similarity,
            status: analysis.identification.status,
          }
        : undefined,
      outcomeStatus: outcome.outcomeStatus,
      thumbnail: verifiedCrop ?? null,
      observationId,
      alertsCreated,
      ...(outcome.privacyQuarantined ? { privacyQuarantined: true } : {}),
    };
  } catch (err) {
    // One bad image never stops the batch.
    return {
      imageId,
      fileName: file.name,
      analyzedAt: new Date().toISOString(),
      duplicate: false,
      error: err instanceof Error ? err.message : "processing failed",
      verdict: "no_tiger",
      qualityUsable: false,
      tigerCount: 0,
      detections: [],
      outcomeStatus: "none",
      alertsCreated: 0,
    };
  }
}

/** Acknowledge / resolve / reopen an alert. */
export async function setAlertStatus(
  id: string,
  status: AlertStatus,
): Promise<void> {
  await store.alerts.updateStatus(id, status);
  revalidatePath("/");
  revalidatePath("/alerts");
}

/**
 * Human review of a review-flagged observation. Records the complete
 * decision (action, chosen tiger, reviewer, reason) in the append-only
 * audit trail while NEVER overwriting the AI's original prediction.
 *
 * @param id        observation id
 * @param input     { action, tigerId (required for CONFIRM /
 *                  ASSIGN_DIFFERENT_TIGER), reason }
 */
export async function reviewObservation(
  id: string,
  input: {
    action: HumanReviewAction;
    tigerId?: string | null;
    reason?: string;
  },
): Promise<{ resolvedAlerts: number; reviewId: string }> {
  const { review, resolvedAlerts, newTigerId } = await applyReview(store, {
    observationId: id,
    action: input.action,
    tigerId: input.tigerId ?? null,
    reason: input.reason,
    // Demo Mode: simulated reviewer identity (Supabase mode can pass a
    // real user id through the same input in the future).
    reviewerId: DEMO_REVIEWER,
  });

  // A newly enrolled individual must be available for FUTURE
  // identification: persist its reference embedding into the gallery
  // (best-effort — the Tiger record + observation are already saved, so
  // a gallery failure never loses the review itself).
  if (newTigerId && input.action === "MARK_NEW_INDIVIDUAL") {
    await enrollNewIndividualInGallery(id, newTigerId);
  }

  revalidatePath("/");
  revalidatePath("/review");
  revalidatePath("/alerts");
  revalidatePath("/tigers");
  return { resolvedAlerts, reviewId: review.id };
}

/**
 * Best-effort gallery enrollment for a human-confirmed new individual:
 * DINOv2-embed the stored reference frame and append the catalogue
 * entry so the individual can be matched in future runs. Never throws —
 * a missing image, offline embedder or unwritable gallery degrades to
 * "enrolled without embedding" (the record persists; future matching
 * simply won't hit this individual until a gallery entry exists).
 */
async function enrollNewIndividualInGallery(
  observationId: string,
  newTigerId: string,
): Promise<void> {
  try {
    const observation = (await store.observations.list()).find(
      (o) => o.id === observationId,
    );
    if (!observation?.imageHash) {
      logBatch("review", "info", `enrollment ${newTigerId}: observation has no stored image — no gallery entry`);
      return;
    }
    const processed = await store.processedImages
      .getByHash(observation.imageHash)
      .catch(() => null);
    if (!processed?.storagePath) {
      logBatch("review", "info", `enrollment ${newTigerId}: original frame not persisted — no gallery entry`);
      return;
    }
    const bytes = await loadImageBytes(processed.storagePath);
    if (!bytes) {
      logBatch("review", "info", `enrollment ${newTigerId}: stored frame unreadable — no gallery entry`);
      return;
    }
    const { vector } = await embedImage(bytes);
    const galleryPath =
      process.env.GALLERY_FILE ?? join(process.cwd(), "data", "gallery.json");
    const gallery = await loadGalleryFromFile(galleryPath);
    const { gallery: next, entry } = applyEnrollment(gallery, {
      action: { type: "enroll", newTigerId, reason: "human-confirmed new individual" },
      embedding: vector,
      source: processed.storagePath,
    });
    if (entry) await saveGalleryToFile(galleryPath, next);
    logBatch(
      "review",
      "info",
      `enrollment ${newTigerId}: gallery entry added from ${processed.storagePath} (${vector.length}d)`,
    );
  } catch (err) {
    logBatch(
      "review",
      "warn",
      `enrollment ${newTigerId}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
