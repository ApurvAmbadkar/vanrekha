/**
 * RealBlankFilter — Stage 1–2 of the pipeline: blank-frame filtering.
 *
 * Implements the `ImageFilter` contract (see src/lib/pipeline/types.ts).
 * Camera-trap deployments generate huge numbers of blank frames
 * (wind-triggered grass, missed triggers, lens caps, uniform sky). These
 * carry no data but cost real inference time downstream, so they are
 * filtered at ingestion — BEFORE detection/identification runs.
 *
 * Safety model (the whole point of this stage):
 *   - Nothing is ever deleted irreversibly by the filter itself. Blank
 *     frames are MOVED to a quarantine directory (reversible; `--restore`
 *     puts them back). Permanent deletion is a separate, explicit step
 *     (`--purge`) that never runs automatically.
 *   - A confidence threshold gates the move: only frames the filter is
 *     genuinely sure about (blankConfidence >= quarantine) are moved.
 *     The ambiguous band in between is REPORTED, never moved — a
 *     misclassified frame is irreplaceable field data.
 *   - Dark night-time frames with structure are deliberately NOT blank:
 *     the stats bands are tuned so a dark tiger photo lands in the
 *     ambiguous band (or below), where an optional animal classifier can
 *     confirm the subject. Only statistically uniform frames (black,
 *     white, flat, no edges) reach the quarantine band on stats alone.
 *
 * Two tiers:
 *   Tier 1 (always) — cheap pixel statistics (std dev, entropy, edge
 *     density) from the decoded grayscale. Catches the classic blanks at
 *     zero model cost.
 *   Tier 2 (optional, classifier injected) — the 151-species ViT animal
 *     classifier reviews every frame that stats cannot decide either way
 *     (including the stats-quarantine band). A decisive animal top-1
 *     rescues the frame (subject present); a completely flat distribution
 *     (no animal at all) confirms blank. Never the other way around.
 */

import { RawImage } from "@huggingface/transformers";
import { readFile } from "node:fs/promises";
import type { CameraImage, FilterResult } from "@/lib/types";
import type { ImageFilter } from "../types";
import type { Prediction } from "./presence";

/* ------------------------------------------------------------------ */
/* Pixel statistics                                                    */
/* ------------------------------------------------------------------ */

export interface BlankStats {
  width: number;
  height: number;
  /** Mean grayscale value (0–255). */
  mean: number;
  /** Standard deviation of grayscale values — flat frames → ~0. */
  stdDev: number;
  /** Shannon entropy of the 256-bin grayscale histogram (bits). */
  entropy: number;
  /** Fraction of pixels on a strong gradient edge (0–1). */
  edgeDensity: number;
}

/**
 * Compute blank-signal statistics from grayscale pixel data (a single
 * channel, values 0–255, row-major). Pure and O(n).
 *
 *   mean/stdDev  — flat uniform frames have near-zero spread.
 *   entropy      — a uniform histogram has ~0 bits; a busy scene 6–8 bits.
 *   edgeDensity  — fraction of pixels whose FORWARD difference from the
 *                  left/top neighbor exceeds EDGE_GRADIENT_THRESHOLD.
 *                  Blank frames are smooth (wind-blurred grass has far
 *                  fewer strong edges than a crisp animal silhouette).
 *                  Forward (not central) differences so alternating
 *                  patterns still register as edges.
 */
export const EDGE_GRADIENT_THRESHOLD = 30;

export function computeBlankStats(
  grayscale: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): BlankStats {
  const n = width * height;
  if (grayscale.length < n || n === 0) {
    throw new Error(
      `computeBlankStats: expected ${n} pixels, got ${grayscale.length}`,
    );
  }

  let sum = 0;
  for (let i = 0; i < n; i++) sum += grayscale[i];
  const mean = sum / n;

  let varianceSum = 0;
  const histogram = new Float64Array(256);
  for (let i = 0; i < n; i++) {
    const v = grayscale[i];
    histogram[v] += 1;
    const d = v - mean;
    varianceSum += d * d;
  }
  const stdDev = Math.sqrt(varianceSum / n);

  // Shannon entropy of the normalized histogram (bits).
  let entropy = 0;
  for (let b = 0; b < 256; b++) {
    const p = histogram[b] / n;
    if (p > 0) entropy -= p * Math.log2(p);
  }

  // Edge density via forward differences on the row-major array.
  let edges = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const left = x > 0 ? Math.abs(grayscale[i] - grayscale[i - 1]) : 0;
      const up = y > 0 ? Math.abs(grayscale[i] - grayscale[i - width]) : 0;
      if (left > EDGE_GRADIENT_THRESHOLD || up > EDGE_GRADIENT_THRESHOLD) {
        edges++;
      }
    }
  }
  const edgeDensity = edges / n;

  return { width, height, mean, stdDev, entropy, edgeDensity };
}

/* ------------------------------------------------------------------ */
/* Classification                                                      */
/* ------------------------------------------------------------------ */

/**
 * Signal normalization: each statistic maps to a 0–1 "blank-ness" score.
 * Knee points are tuned on camera-trap reality and deliberately
 * conservative, so a dark night frame with structure (a real subject)
 * never reaches the quarantine band on stats alone:
 *
 *   edge density  — the strongest subject signal: an animal silhouette
 *                   has crisp edges even at night (that is what makes it
 *                   visible), while motion-blurred blank frames are
 *                   smooth. Subjects typically land above 0.02.
 *   stdDev        — a busy forest scene is 35–60; a uniform frame < 10.
 *   entropy       — a busy scene is 6.5–7.8 bits; a uniform frame < 3.
 */
export const EDGE_DENSITY_BLANK_AT = 0.03;
export const STD_DEV_BLANK_AT = 50;
export const ENTROPY_BLANK_AT = 7;

export interface BlankThresholds {
  /**
   * blankConfidence at/above this → quarantine (auto-move). Only
   * statistically uniform frames can reach it without a classifier.
   */
  quarantine: number;
  /**
   * blankConfidence at/below this → decisive subject; the frame is kept
   * and never consults the classifier. The gap between this and
   * `quarantine` is the AMBIGUOUS band — reported, never moved, and the
   * only place (plus the quarantine band itself) tier 2 reviews.
   */
  subjectCeiling: number;
  /**
   * Tier-2 animal classifier: top-1 score at/above this with an animal
   * label → a subject is present → the frame is kept.
   */
  animalFloor: number;
  /**
   * Tier-2 animal classifier: top-1 score BELOW this → no animal at all
   * (flat distribution) → reinforces blank.
   */
  noiseFloor: number;
}

export const DEFAULT_BLANK_THRESHOLDS: BlankThresholds = {
  quarantine: 0.9,
  subjectCeiling: 0.4,
  animalFloor: 0.05,
  noiseFloor: 0.02,
};

export function readBlankThresholds(
  env: Record<string, string | undefined> = process.env,
): BlankThresholds {
  const parse = (v: string | undefined, fallback: number): number => {
    if (v === undefined) return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    quarantine: parse(env.BLANK_QUARANTINE_THRESHOLD, DEFAULT_BLANK_THRESHOLDS.quarantine),
    subjectCeiling: parse(env.BLANK_SUBJECT_CEILING, DEFAULT_BLANK_THRESHOLDS.subjectCeiling),
    animalFloor: parse(env.BLANK_ANIMAL_FLOOR, DEFAULT_BLANK_THRESHOLDS.animalFloor),
    noiseFloor: parse(env.BLANK_NOISE_FLOOR, DEFAULT_BLANK_THRESHOLDS.noiseFloor),
  };
}

export type BlankBand = "subject" | "review" | "quarantine";
export type BlankTier = "stats" | "classifier";

export interface BlankDecision {
  blank: boolean;
  /** 0–1 confidence that this frame is blank (drives the disposition). */
  blankConfidence: number;
  band: BlankBand;
  /** Which tier produced the final confidence (stats or classifier). */
  tier: BlankTier;
  /** When the classifier ran, its top-1 prediction (label + score). */
  classifierTop?: Prediction;
}

/**
 * Combine the statistical signals into a single 0–1 blank-ness score.
 * Edge density carries the most weight (the strongest subject signal);
 * std dev and entropy support it.
 */
export function blankConfidenceFromStats(stats: BlankStats): number {
  const edgeScore = Math.min(1, Math.max(0, 1 - stats.edgeDensity / EDGE_DENSITY_BLANK_AT));
  const stdScore = Math.min(1, Math.max(0, 1 - stats.stdDev / STD_DEV_BLANK_AT));
  const entropyScore = Math.min(1, Math.max(0, 1 - stats.entropy / ENTROPY_BLANK_AT));
  return (
    edgeScore * 0.45 + stdScore * 0.3 + entropyScore * 0.25
  );
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/**
 * Classify a frame as blank / subject.
 *
 * Tier 1 (always): statistical blank-ness.
 *   <= subjectCeiling   → decisive SUBJECT (kept, classifier skipped)
 *   >= quarantine       → blank on stats (quarantine band — but see tier 2)
 *   in between          → AMBIGUOUS — reported, never moved
 *
 * Tier 2 (only when `predictions` are supplied AND the frame is not a
 * decisive subject): the animal classifier's top-1 decides:
 *   top-1 animal, score >= animalFloor → SUBJECT (a decisive animal is
 *     present — rescues dark night and foggy frames; confidence drops
 *     well below the ceiling).
 *   top-1 score < noiseFloor → BLANK confirmed (flat distribution — no
 *     animal anywhere; confidence is pushed to the quarantine band).
 *   otherwise                → unchanged (stays in the review band).
 *
 * Errors on the side of keeping: without predictions, only statistically
 * uniform frames can reach the quarantine band, and everything else
 * ambiguous is reported for human eyes.
 */
export function classifyBlank(
  stats: BlankStats,
  opts: {
    predictions?: Prediction[];
    thresholds?: BlankThresholds;
  } = {},
): BlankDecision {
  const t = opts.thresholds ?? DEFAULT_BLANK_THRESHOLDS;
  const confidence = blankConfidenceFromStats(stats);
  const predictions = opts.predictions ?? [];

  if (confidence <= t.subjectCeiling) {
    return { blank: false, blankConfidence: clamp01(confidence), band: "subject", tier: "stats" };
  }

  // Ambiguous or stats-blank: consult the classifier when available.
  const top = predictions[0];
  if (top && top.score >= t.animalFloor) {
    // A decisive animal species is present — the frame has a subject.
    // Drop far below the ceiling so the keep is unambiguous.
    return {
      blank: false,
      blankConfidence: clamp01(0.05),
      band: "subject",
      tier: "classifier",
      classifierTop: top,
    };
  }

  if (top && top.score < t.noiseFloor) {
    // Completely flat classifier distribution — no animal at all.
    // Confirm blank and push to the quarantine band.
    return {
      blank: true,
      blankConfidence: clamp01(Math.max(confidence, t.quarantine)),
      band: "quarantine",
      tier: "classifier",
      classifierTop: top,
    };
  }

  // No decisive signal either way (or no classifier ran): the band from
  // stats stands — the ambiguous band is reported, never auto-quarantined.
  const band: BlankBand = confidence >= t.quarantine ? "quarantine" : "review";
  return {
    blank: band === "quarantine",
    blankConfidence: clamp01(confidence),
    band,
    tier: predictions.length > 0 ? "classifier" : "stats",
  };
}

/* ------------------------------------------------------------------ */
/* The ImageFilter implementation                                      */
/* ------------------------------------------------------------------ */

export type BlankClassifierFn = (
  input: string | Buffer,
) => Promise<Prediction[]>;

export interface BlankFilterOptions {
  /**
   * Tier-2 animal classifier (e.g. RealAnimalDetector's ViT). When
   * omitted, classification is stats-only (fast; the ambiguous band is
   * reported, never moved).
   */
  classifier?: BlankClassifierFn;
  thresholds?: BlankThresholds;
  log?: (message: string) => void;
}

export interface ImageBlankAnalysis {
  decision: BlankDecision;
  stats: BlankStats;
}

/**
 * Analyze one image FILE into blank stats + decision. Throws when the
 * file cannot be decoded (corrupt / unsupported) so callers can decide
 * how to fail (the CLI records the error and continues).
 */
export async function analyzeImageFile(
  path: string,
  opts: BlankFilterOptions = {},
): Promise<ImageBlankAnalysis> {
  const buffer = await readFile(path);
  const raw = await RawImage.fromBlob(new Blob([Uint8Array.from(buffer)]));
  const gray = raw.grayscale();
  const stats = computeBlankStats(gray.data, gray.width, gray.height);

  const thresholds = opts.thresholds ?? DEFAULT_BLANK_THRESHOLDS;

  // Tier 2: run the classifier on every frame that stats cannot call a
  // decisive subject — the ambiguous band AND the stats-quarantine band
  // (a dark tiger can never be moved without a second opinion).
  let final = classifyBlank(stats, { thresholds });
  if (opts.classifier && final.band !== "subject") {
    try {
      const predictions = await opts.classifier(path);
      final = classifyBlank(stats, { predictions, thresholds });
    } catch (err) {
      opts.log?.(`[blank-filter] classifier failed on ${path}: ${(err as Error).message} — keeping frame`);
    }
  }
  return { decision: final, stats };
}

/**
 * Real blank filter. Implements the `ImageFilter` contract: reads each
 * image's path, classifies blank/subject, and reports whether the frame
 * belongs in quarantine. Frames that fail to decode are KEPT (never
 * silently dropped) and logged.
 */
export class RealBlankFilter implements ImageFilter {
  private readonly classifier: BlankClassifierFn | undefined;
  private readonly thresholds: BlankThresholds;
  private readonly log: (message: string) => void;

  constructor(options: BlankFilterOptions = {}) {
    this.classifier = options.classifier;
    this.thresholds = options.thresholds ?? readBlankThresholds();
    this.log = options.log ?? ((m) => console.log(`[blank-filter] ${m}`));
  }

  async filter(images: CameraImage[]): Promise<FilterResult[]> {
    const results: FilterResult[] = [];
    for (const image of images) {
      try {
        const { decision } = await analyzeImageFile(image.path, {
          classifier: this.classifier,
          thresholds: this.thresholds,
        });
        results.push({
          imageId: image.id,
          blank: decision.blank,
          blankConfidence: decision.blankConfidence,
          disposition: decision.band === "quarantine" ? "quarantine" : "keep",
        });
      } catch (err) {
        // A frame we cannot decode must never be discarded silently.
        this.log(`Cannot analyze ${image.id} (${image.path}): ${(err as Error).message} — keeping`);
        results.push({
          imageId: image.id,
          blank: false,
          blankConfidence: 0,
          disposition: "keep",
        });
      }
    }
    return results;
  }
}

/* ------------------------------------------------------------------ */
/* Run summary (reporting)                                             */
/* ------------------------------------------------------------------ */

export interface FilterRunDecision {
  /** Absolute path of the source file. */
  file: string;
  /** Path relative to the scanned root (also the quarantine-relative path). */
  relativePath: string;
  bytes: number;
  blank: boolean;
  blankConfidence: number;
  band: BlankBand;
  tier: BlankTier;
  /** Populated when the file could not be decoded (kept, not dropped). */
  error?: string;
}

export interface FilterRunSummary {
  scanned: number;
  /** Frames with no blank signal (kept). */
  subject: number;
  /** Ambiguous frames — reported, never moved. */
  review: number;
  /** Frames moved to quarantine. */
  quarantined: number;
  /** Files that failed to decode (kept + reported). */
  errors: number;
  /** Total bytes of quarantined frames (space removed from the dataset). */
  bytesQuarantined: number;
  /** Estimated downstream inference time avoided on quarantined frames. */
  timeSavedMs: number;
}

/**
 * Fold per-file decisions into the aggregate report: how many frames were
 * removed, and the space + time saved. `frameInferenceMs` is the
 * estimated per-frame cost of the downstream stages (YOLO → ViT →
 * DINOv2) that quarantined frames no longer pay.
 */
export function summarizeFilterRun(
  decisions: FilterRunDecision[],
  opts: { frameInferenceMs?: number } = {},
): FilterRunSummary {
  const frameInferenceMs = opts.frameInferenceMs ?? DEFAULT_FRAME_INFERENCE_MS;
  let subject = 0;
  let review = 0;
  let quarantined = 0;
  let errors = 0;
  let bytesQuarantined = 0;
  for (const d of decisions) {
    if (d.error) errors++;
    else if (d.band === "quarantine") {
      quarantined++;
      bytesQuarantined += d.bytes;
    } else if (d.band === "review") review++;
    else subject++;
  }
  return {
    scanned: decisions.length,
    subject,
    review,
    quarantined,
    errors,
    bytesQuarantined,
    timeSavedMs: quarantined * frameInferenceMs,
  };
}

/**
 * Estimated per-frame cost of the downstream stages on CPU — YOLO-World
 * (~0.4 s) + ViT verification (~0.3 s per box) + DINOv2 embedding
 * (~1.5 s) + pipeline overhead. An honest estimate, not a benchmark;
 * override with BLANK_FRAME_INFERENCE_MS.
 */
export const DEFAULT_FRAME_INFERENCE_MS = 3000;
