/**
 * Stripe-pattern extraction — the flank-isolation step of individual
 * identification.
 *
 * Given a tiger crop, this module isolates the flank region and measures
 * the stripe pattern in REAL pixels (no model):
 *
 *   density    — horizontal edge energy across the flank. Tiger stripes
 *                are roughly vertical dark bands, so they produce strong
 *                |dx| gradients; uniform / motion-blurred regions do not.
 *   coverage   — fraction of the flank that is dark stripe band (pixels
 *                well below the flank's own mean brightness).
 *   regularity — periodicity of the stripe layout: the peak normalized
 *                autocorrelation of the per-column dark profile. Real
 *                stripe patterns are quasi-periodic; noise is not.
 *   signature  — a fixed-length (STRIPE_SIGNATURE_DIM) descriptor: the
 *                per-column dark-band coverage profile of the flank,
 *                L2-normalized. It is a COARSE, honest proxy for "where
 *                the stripes sit in this frame" — stored per observation
 *                so the database is queryable by stripe characteristics.
 *                It is NOT identity: two frames of the same flank from
 *                different angles produce different profiles. Identity
 *                matching stays with the DINOv2 embedding (see match.ts).
 *
 * The `present` gate is used by enrollment: a frame with no detectable
 * stripe pattern must never be auto-enrolled as a new individual.
 */

import { readFile } from "node:fs/promises";
import { RawImage } from "@huggingface/transformers";

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Length of the stored stripe signature descriptor. */
export const STRIPE_SIGNATURE_DIM = 32;

/**
 * Presence score at/above this → the crop clearly carries a stripe
 * pattern. Tuned so real tiger flanks pass and uniform/noise frames fail
 * (see stripe-signature.test.ts); override with STRIPE_PRESENT_THRESHOLD.
 */
export const DEFAULT_STRIPE_PRESENT_THRESHOLD = 0.35;

/** Horizontal edge energy that maps to density = 1 (per-pixel |dx|). */
const EDGE_NORMALIZER = 40;

/** A pixel this far below the flank mean counts as dark stripe band. */
const DARK_MARGIN = 25;

/** Flank region: the central band of the crop where stripes concentrate. */
const FLANK_X: [number, number] = [0.05, 0.95];
const FLANK_Y: [number, number] = [0.2, 0.8];

/** Downsampled column profile length used for regularity. */
const PROFILE_COLS = 64;

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface StripeSignature {
  /** True when the crop clearly carries a stripe pattern. */
  present: boolean;
  /** 0–1 overall stripe presence/quality score. */
  score: number;
  /** 0–1 horizontal edge energy (vertical dark bands → high). */
  density: number;
  /** 0–1 dark-band coverage of the flank region. */
  coverage: number;
  /** 0–1 periodicity of the stripe layout (autocorrelation peak). */
  regularity: number;
  /** Isolated flank region, as fractions of the source image. */
  flankBox: { x: number; y: number; width: number; height: number };
  /** Per-column dark-band coverage profile (STRIPE_SIGNATURE_DIM). */
  signature: number[];
}

/* ------------------------------------------------------------------ */
/* Pure computation                                                    */
/* ------------------------------------------------------------------ */

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/**
 * Compute the stripe signature from grayscale pixel data (values 0–255,
 * row-major). Pure and O(n) over the flank region.
 */
export function computeStripeSignature(
  grayscale: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): StripeSignature {
  const n = width * height;
  if (grayscale.length < n || n === 0) {
    throw new Error(
      `computeStripeSignature: expected ${n} pixels, got ${grayscale.length}`,
    );
  }

  const x0 = Math.max(0, Math.round(width * FLANK_X[0]));
  const x1 = Math.min(width, Math.round(width * FLANK_X[1]));
  const y0 = Math.max(0, Math.round(height * FLANK_Y[0]));
  const y1 = Math.min(height, Math.round(height * FLANK_Y[1]));
  const flankW = x1 - x0;
  const flankH = y1 - y0;

  // Per-cell stats over the flank region: mean brightness + |dx| energy.
  const gridX = STRIPE_SIGNATURE_DIM;
  const gridY = 8;
  const cellW = flankW / gridX;
  const cellH = flankH / gridY;
  const cellDensity = new Array<number>(gridX * gridY).fill(0);
  const cellCoverage = new Array<number>(gridX).fill(0);

  let flankSum = 0;
  let flankCount = 0;
  let edgeSum = 0;
  let darkCount = 0;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * width + x;
      const v = grayscale[i];
      flankSum += v;
      flankCount++;
      // Horizontal gradient (left neighbor) — tiger stripes are vertical.
      const dx = x > x0 ? Math.abs(v - grayscale[i - 1]) : 0;
      edgeSum += dx;
      const gx = Math.min(gridX - 1, Math.floor((x - x0) / cellW));
      const gy = Math.min(gridY - 1, Math.floor((y - y0) / cellH));
      cellDensity[gy * gridX + gx] += dx;
      cellCoverage[gx] += 1;
    }
  }
  const flankMean = flankSum / flankCount;
  const density = clamp01(edgeSum / flankCount / EDGE_NORMALIZER);

  // Dark-band coverage: fraction of flank pixels well below its own mean.
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (grayscale[y * width + x] < flankMean - DARK_MARGIN) darkCount++;
    }
  }
  const coverage = darkCount / flankCount;

  // Per-column dark profile → regularity + queryable signature.
  const darkCol = new Array<number>(gridX).fill(0);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const gx = Math.min(gridX - 1, Math.floor((x - x0) / cellW));
      if (grayscale[y * width + x] < flankMean - DARK_MARGIN) darkCol[gx] += 1;
    }
  }
  // Per-column dark coverage: each grid column spans the full flank
  // height, so normalize by the column pixel count.
  const colPixels = flankH * cellW;
  for (let gx = 0; gx < gridX; gx++) {
    darkCol[gx] = clamp01(darkCol[gx] / colPixels);
  }

  // Regularity: spectral concentration of the downsampled column
  // profile — the fraction of (mean-subtracted) energy at the dominant
  // frequency. A quasi-periodic stripe layout concentrates energy in a
  // few bins (high ratio); noise spreads it evenly across bins (low
  // ratio), and a flat profile has none at all. Far more discriminative
  // than a max-over-lags autocorrelation, which noise can match.
  const profile = new Array<number>(PROFILE_COLS).fill(0);
  for (let c = 0; c < PROFILE_COLS; c++) {
    const gx = Math.min(gridX - 1, Math.floor((c / PROFILE_COLS) * gridX));
    profile[c] = darkCol[gx];
  }
  const profileMean = profile.reduce((s, v) => s + v, 0) / profile.length;
  let total = 0;
  let peak = 0;
  for (let k = 1; k <= Math.floor(PROFILE_COLS / 2); k++) {
    let re = 0;
    let im = 0;
    for (let t = 0; t < PROFILE_COLS; t++) {
      const angle = (2 * Math.PI * k * t) / PROFILE_COLS;
      const d = profile[t] - profileMean;
      re += d * Math.cos(angle);
      im += d * Math.sin(angle);
    }
    const energy = re * re + im * im;
    total += energy;
    if (energy > peak) peak = energy;
  }
  const regularity = total > 0 ? peak / total : 0;

  // Score: the *pattern* signals (coverage + periodicity) carry more
  // weight than raw edge energy, so texture/noise with edges but no
  // stripe layout cannot pass the presence gate.
  const score = clamp01(density * 0.35 + coverage * 0.35 + regularity * 0.3);

  // Queryable signature: L2-normalized per-column dark-band profile.
  let sigNorm = 0;
  for (const v of darkCol) sigNorm += v * v;
  sigNorm = Math.sqrt(sigNorm);
  const signature =
    sigNorm > 0 ? darkCol.map((v) => v / sigNorm) : new Array<number>(gridX).fill(0);

  const threshold =
    Number(process.env.STRIPE_PRESENT_THRESHOLD) || DEFAULT_STRIPE_PRESENT_THRESHOLD;

  return {
    present: score >= threshold,
    score,
    density,
    coverage,
    regularity,
    flankBox: {
      x: x0 / width,
      y: y0 / height,
      width: flankW / width,
      height: flankH / height,
    },
    signature,
  };
}

/** Decode an image file and compute its stripe signature. */
export async function stripeSignatureFromFile(
  path: string,
): Promise<StripeSignature> {
  const buffer = await readFile(path);
  const raw = await RawImage.fromBlob(new Blob([Uint8Array.from(buffer)]));
  const gray = raw.grayscale();
  return computeStripeSignature(gray.data, gray.width, gray.height);
}
