/**
 * The 100-frame demo batch — a concrete, reviewable camera-trap batch.
 *
 * 100 frames: 85 blank · 12 tiger sightings · 3 other-wildlife candidates.
 * The 12 tiger and 3 wildlife frames carry REAL bundled photos (Wikimedia
 * Commons, see data/gallery/README.md — stand-ins, not the actual Pench
 * individuals) served to the browser via /frames/<file>. Every one of the
 * 15 retained candidate frames lands in the run's "Verify detections"
 * double-check, where a human confirms or rejects the tiger sighting.
 *
 * Deterministic: same inputs → identical frames, photos, scores, and
 * timestamps on every run.
 */

import type {
  BatchDetection,
  BatchRunResult,
  BatchSummary,
  DetectionStatus,
} from "./types";

/** Fixed run window — no Date.now, so timestamps are stable. */
const BASE_TIMESTAMP = Date.UTC(2026, 7, 16, 4, 0); // 2026-08-16T04:00:00Z

export const BATCH100_TOTALS = {
  imagesProcessed: 100,
  blank: 85,
  tigers: 12,
  wildlife: 3,
} as const;

/** Bundled photo per tiger frame — served from /frames/<file>. */
const TIGER_PHOTOS = [
  { photo: "raj.jpg", tigerId: "T-001", tigerName: "Collarwali" },
  { photo: "maya.jpg", tigerId: "T-002", tigerName: "Langdi" },
  { photo: "bheem.jpg", tigerId: "T-003", tigerName: "Patdev" },
  { photo: "kali.jpg", tigerId: "T-004", tigerName: "Swastik" },
] as const;

/** Bundled negative photos for the wildlife-candidate frames. */
const WILDLIFE_FRAMES = [
  { photo: "negative-deer.jpg", species: "chital (deer)" },
  { photo: "negative-deer.jpg", species: "chital (deer)" },
  { photo: "negative-leopard.jpg", species: "leopard" },
] as const;

export interface Batch100Frame {
  /** IMG-0001 … IMG-0100. */
  frame: string;
  kind: "blank" | "tiger" | "wildlife";
  station: { id: string; name: string };
  /** ISO capture timestamp (fixed base + deterministic offset). */
  timestamp: string;
  /** /frames/<file> URL — null for blank frames. */
  photo: string | null;
  tigerId: string | null;
  tigerName: string | null;
  /** Wildlife-candidate species label. */
  species: string | null;
  /** YOLO-World detection confidence. */
  yolo: number;
  /** DINOv2 similarity (null when unavailable / rejected). */
  dino: number | null;
  status: DetectionStatus;
}

interface Batch100Input {
  stations: Array<{ id: string; name: string }>;
  tigers: string[];
}

/** Small deterministic PRNG (mulberry32) — stable across Node versions. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded Fisher–Yates shuffle — deterministic frame order. */
function seededShuffle<T>(items: T[], rng: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pad(n: number): string {
  return `IMG-${String(n).padStart(4, "0")}`;
}

/**
 * Build the 100 deterministic frames. Tigers cycle through the bundled
 * photos (each real photo stands in for a capture of that individual —
 * see data/gallery/README.md); wildlife frames reuse the deer/leopard
 * negatives. Stations spread deterministically across the input list.
 */
export function buildBatch100Frames(input: Batch100Input): Batch100Frame[] {
  const { stations, tigers } = input;
  if (stations.length === 0) throw new Error("100-frame batch needs camera stations");
  if (tigers.length === 0) throw new Error("100-frame batch needs enrolled tigers");

  const stationAt = (i: number) => stations[(i * 7) % stations.length];
  const tsAt = (i: number) => new Date(BASE_TIMESTAMP + i * 17 * 60_000).toISOString();

  const frames: Batch100Frame[] = [];

  // 85 blank frames — nothing retained, no photo.
  for (let i = 0; i < BATCH100_TOTALS.blank; i++) {
    frames.push({
      frame: pad(i + 1),
      kind: "blank",
      station: stationAt(i),
      timestamp: tsAt(i),
      photo: null,
      tigerId: null,
      tigerName: null,
      species: null,
      yolo: 0,
      dino: null,
      status: "none",
    });
  }

  // 12 tiger frames: 8 confident gallery matches (each of the 4 bundled
  // photos used twice), 2 possible (review band), 2 unknown (new
  // individuals). Fixed scores — deterministic by construction.
  const tigerSpecs: Array<{
    photo: string;
    tigerId: string | null;
    tigerName: string | null;
    status: DetectionStatus;
    yolo: number;
    dino: number | null;
  }> = [
    ...TIGER_PHOTOS.map((p) => ({ ...p, status: "confident" as const, yolo: 0.94, dino: 0.91 })),
    ...TIGER_PHOTOS.map((p) => ({ ...p, status: "confident" as const, yolo: 0.89, dino: 0.86 })),
    { photo: "query-unknown-swimming.jpg", tigerId: tigers[0] ?? null, tigerName: null, status: "possible" as const, yolo: 0.78, dino: 0.67 },
    { photo: "query-unknown-portrait.jpg", tigerId: tigers[1] ?? null, tigerName: null, status: "possible" as const, yolo: 0.72, dino: 0.63 },
    { photo: "query-unknown-portrait.jpg", tigerId: null, tigerName: null, status: "unknown" as const, yolo: 0.81, dino: 0.51 },
    { photo: "query-self-t001.jpg", tigerId: null, tigerName: null, status: "unknown" as const, yolo: 0.77, dino: 0.44 },
  ];

  for (let t = 0; t < tigerSpecs.length; t++) {
    const i = BATCH100_TOTALS.blank + t;
    const spec = tigerSpecs[t];
    frames.push({
      frame: pad(i + 1),
      kind: "tiger",
      station: stationAt(i),
      timestamp: tsAt(i),
      photo: `/frames/${spec.photo}`,
      tigerId: spec.tigerId,
      tigerName: spec.tigerName,
      species: null,
      yolo: spec.yolo,
      dino: spec.dino,
      status: spec.status,
    });
  }

  // 3 wildlife candidates — YOLO boxes on deer/leopard frames that the
  // species check rejected; sent to the human double-check regardless.
  for (let w = 0; w < WILDLIFE_FRAMES.length; w++) {
    const i = BATCH100_TOTALS.blank + tigerSpecs.length + w;
    const spec = WILDLIFE_FRAMES[w];
    frames.push({
      frame: pad(i + 1),
      kind: "wildlife",
      station: stationAt(i),
      timestamp: tsAt(i),
      photo: `/frames/${spec.photo}`,
      tigerId: null,
      tigerName: null,
      species: spec.species,
      yolo: 0.34 + w * 0.06,
      dino: null,
      status: "possible",
    });
  }

  // Deterministic order — blanks and sightings interleaved like a real
  // SD-card dump, but identical on every run.
  return seededShuffle(frames, mulberry32(0xbeef_100));
}

/**
 * Run the deterministic 100-frame demo batch.
 */
export function runDemoBatch100(input: Batch100Input): BatchRunResult {
  const frames = buildBatch100Frames(input);

  const detections: BatchDetection[] = frames
    .filter((f) => f.kind !== "blank")
    .map((f) => ({
      imageId: f.frame,
      index: 1,
      cameraId: f.station.id,
      stationName: f.station.name,
      timestamp: f.timestamp,
      tigerId: f.tigerId,
      yoloConfidence: f.yolo,
      verificationConfidence: f.kind === "tiger" ? 0.62 + f.yolo * 0.3 : null,
      dinoSimilarity: f.dino,
      status: f.status,
      thumbnail: f.photo,
      species: f.species,
    }));

  const summary: BatchSummary = {
    imagesProcessed: 100,
    imagesFiltered: BATCH100_TOTALS.blank,
    imagesAccepted: 15,
    tigerCandidates: 15,
    candidatesRejected: 3,
    verifiedTigers: 12,
    knownMatches: 8,
    possibleMatches: 2,
    unknownIndividuals: 2,
    otherWildlife: 3,
    humanDetected: 0,
    reviewRequired: 15,
    alerts: 2,
    successes: 100,
    failures: 0,
  };

  const startedAt = new Date(BASE_TIMESTAMP).toISOString();

  return {
    mode: "demo",
    batchId: "BATCH-100",
    startedAt,
    completedAt: new Date(BASE_TIMESTAMP + 5 * 60_000).toISOString(),
    summary,
    detections,
    errors: [],
    duplicates: [],
    simulated: true,
    observationsCreated: 12,
    alertsCreated: 2,
  };
}
