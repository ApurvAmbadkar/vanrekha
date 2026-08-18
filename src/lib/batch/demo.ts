/**
 * Demo-mode batch simulation — DETERMINISTIC.
 *
 * Every run with the same inputs produces the exact same totals and the
 * exact same detection rows (fixed PRNG seed, fixed base date). Totals
 * are fixed constants chosen to be logically consistent:
 *
 *   38,421 received = 26,374 accepted + 12,047 blank/unusable quarantined
 *   4,120 candidates = 3,670 verified + 450 species-rejected
 *   3,670 verified  = 3,270 known + 280 possible + 120 unknown
 *   400 review      = 280 possible + 120 unknown
 *   Other wildlife 22,592 · human detected 112 · alerts 6
 *
 * Nothing here writes to the observation/alert store — demo results are
 * a simulated demonstration and are always labeled as such in the UI.
 */

import type {
  BatchDetection,
  BatchRunResult,
  BatchSummary,
  DetectionStatus,
} from "./types";

/** Fixed seed → identical results on every run. */
const SEED = 0x5ec2_0260;

/** Fixed 30-day window (no Date.now) so timestamps are stable too. */
const BASE_TIMESTAMP = Date.UTC(2026, 6, 18); // 2026-07-18T00:00:00Z

export const DEMO_TOTALS = {
  imagesProcessed: 38_421,
  imagesFiltered: 12_047,
  tigerCandidates: 4_120,
  verifiedTigers: 3_670,
  knownMatches: 3_270,
  possibleMatches: 280,
  unknownIndividuals: 120,
  alerts: 6,
  reviewRequired: 400,
  /** Non-blank frames with wildlife but no tiger (live run counters). */
  otherWildlife: 22_592,
  /** Frames containing a person — privacy-quarantined, never observations. */
  humanDetected: 112,
} as const;

export const DEMO_IMAGES_ACCEPTED =
  DEMO_TOTALS.imagesProcessed - DEMO_TOTALS.imagesFiltered;

export const DEMO_CANDIDATES_REJECTED =
  DEMO_TOTALS.tigerCandidates - DEMO_TOTALS.verifiedTigers;

/**
 * One tiger per frame × 3,610, two tigers × 30 frames, and 450 rejected
 * candidates — 3,610 + 60 + 450 = 4,120 detection rows, exactly the
 * summary's candidate count (verified 3,670 + rejected 450).
 */
const SINGLE_TIGER_FRAMES = 3_610;
const DOUBLE_TIGER_FRAMES = 30;

/** One deterministic corrupted frame — batches survive per-image failures. */
const FAILED_IMAGE = { id: "IMG-0128", message: "corrupted image — could not decode" };

interface SimStation {
  id: string;
  name: string;
  zone: string;
}

interface DemoInput {
  stations: SimStation[];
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

/** Pick n distinct integers in [1, max]. Deterministic for a given rng. */
function pickUnique(rng: () => number, n: number, max: number): number[] {
  const seen = new Set<number>();
  let guard = 0;
  while (seen.size < n && guard < max * 4) {
    seen.add(1 + Math.floor(rng() * max));
    guard += 1;
  }
  return [...seen];
}

function pad(id: number): string {
  return `IMG-${String(id).padStart(4, "0")}`;
}

/** Seeded Fisher–Yates shuffle (deterministic, exact counts preserved). */
function seededShuffle<T>(items: T[], rng: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function range(lo: number, hi: number, rng: () => number): number {
  return lo + rng() * (hi - lo);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Run the deterministic demo batch.
 * Throws only on genuinely invalid input (e.g. empty tiger list).
 */
export function runDemoBatch(input: DemoInput): BatchRunResult {
  const stations = input.stations;
  const tigers = input.tigers;
  if (stations.length === 0) throw new Error("Demo batch needs camera stations");
  if (tigers.length === 0) throw new Error("Demo batch needs enrolled tigers");

  const rng = mulberry32(SEED);

  // --- Statuses: exactly 3,270 confident / 280 possible / 120 unknown. ---
  const statusPool: DetectionStatus[] = [
    ...Array<DetectionStatus>(DEMO_TOTALS.knownMatches).fill("confident"),
    ...Array<DetectionStatus>(DEMO_TOTALS.possibleMatches).fill("possible"),
    ...Array<DetectionStatus>(DEMO_TOTALS.unknownIndividuals).fill("unknown"),
  ];
  const statuses = seededShuffle(statusPool, rng);

  // 3,610 single-tiger + 30 double-tiger + 450 rejected-candidate images —
  // all disjoint, picked deterministically out of the 38,421-image dataset.
  const imageNumbers = pickUnique(
    rng,
    SINGLE_TIGER_FRAMES + DOUBLE_TIGER_FRAMES + DEMO_CANDIDATES_REJECTED,
    DEMO_TOTALS.imagesProcessed,
  );
  const singleNumbers = imageNumbers.slice(0, SINGLE_TIGER_FRAMES);
  const doubleNumbers = imageNumbers.slice(
    SINGLE_TIGER_FRAMES,
    SINGLE_TIGER_FRAMES + DOUBLE_TIGER_FRAMES,
  );
  const rejectedNumbers = imageNumbers.slice(
    SINGLE_TIGER_FRAMES + DOUBLE_TIGER_FRAMES,
  );

  const detections: BatchDetection[] = [];

  const pushDetection = (
    imageId: string,
    tigerId: string | null,
    status: DetectionStatus,
    index: number,
    differFrom?: number,
  ): number => {
    const station = stations[Math.floor(rng() * stations.length)];
    let yolo: number;
    let dino: number | null;
    if (status === "confident") {
      yolo = range(0.8, 0.97, rng);
      dino = range(0.8, 0.96, rng);
    } else if (status === "possible") {
      yolo = range(0.62, 0.86, rng);
      dino = range(0.6, 0.79, rng);
    } else {
      yolo = range(0.55, 0.8, rng);
      dino = range(0.3, 0.59, rng);
    }
    // A multi-tiger frame keeps one confidence PER BOX — redraw until the
    // rounded values differ so two tigers in one image never share a score.
    if (differFrom !== undefined) {
      let guard = 0;
      while (round2(yolo) === differFrom && guard < 8) {
        yolo = range(0.55, 0.97, rng);
        guard += 1;
      }
    }
    const captureOffset = Math.floor(rng() * 30 * 24 * 60); // minutes within 30d
    detections.push({
      imageId,
      index,
      cameraId: station.id,
      stationName: station.name,
      timestamp: new Date(BASE_TIMESTAMP + captureOffset * 60_000).toISOString(),
      tigerId,
      yoloConfidence: round2(yolo),
      verificationConfidence: round2(range(0.12, 0.42, rng)),
      dinoSimilarity: dino === null ? null : round2(dino),
      status,
    });
    return round2(yolo);
  };

  // 3,610 single-tiger frames.
  for (let i = 0; i < singleNumbers.length; i++) {
    const status = statuses[i];
    const tigerId = status === "unknown" ? null : tigers[Math.floor(rng() * tigers.length)];
    pushDetection(pad(singleNumbers[i]), tigerId, status, 1);
  }

  // 30 double-tiger frames (Tiger #1 + Tiger #2, each processed independently).
  for (let d = 0; d < doubleNumbers.length; d++) {
    const s1 = statuses[SINGLE_TIGER_FRAMES + d * 2];
    const s2 = statuses[SINGLE_TIGER_FRAMES + d * 2 + 1];
    const t1 = s1 === "unknown" ? null : tigers[Math.floor(rng() * tigers.length)];
    const t2 = s2 === "unknown" ? null : tigers[Math.floor(rng() * tigers.length)];
    const yolo1 = pushDetection(pad(doubleNumbers[d]), t1, s1, 1);
    pushDetection(pad(doubleNumbers[d]), t2, s2, 2, yolo1);
  }

  // 450 ViT-rejected candidates on images without verified tigers.
  for (const imgNo of rejectedNumbers) {
    const station = stations[Math.floor(rng() * stations.length)];
    detections.push({
      imageId: pad(imgNo),
      index: 1,
      cameraId: station.id,
      stationName: station.name,
      timestamp: new Date(
        BASE_TIMESTAMP + Math.floor(rng() * 30 * 24 * 60) * 60_000,
      ).toISOString(),
      tigerId: null,
      yoloConfidence: round2(range(0.15, 0.6, rng)),
      verificationConfidence: null,
      dinoSimilarity: null,
      status: "rejected",
    });
  }

  const summary: BatchSummary = {
    imagesProcessed: DEMO_TOTALS.imagesProcessed,
    imagesFiltered: DEMO_TOTALS.imagesFiltered,
    imagesAccepted: DEMO_IMAGES_ACCEPTED,
    tigerCandidates: DEMO_TOTALS.tigerCandidates,
    candidatesRejected: DEMO_CANDIDATES_REJECTED,
    verifiedTigers: DEMO_TOTALS.verifiedTigers,
    knownMatches: DEMO_TOTALS.knownMatches,
    possibleMatches: DEMO_TOTALS.possibleMatches,
    unknownIndividuals: DEMO_TOTALS.unknownIndividuals,
    alerts: DEMO_TOTALS.alerts,
    reviewRequired: DEMO_TOTALS.reviewRequired,
    otherWildlife: DEMO_TOTALS.otherWildlife,
    humanDetected: DEMO_TOTALS.humanDetected,
    successes: DEMO_TOTALS.imagesProcessed - 1, // one deterministic failure
    failures: 1,
  };

  const startedAt = new Date(BASE_TIMESTAMP).toISOString();
  const batchId = `BATCH-DEMO-${DEMO_TOTALS.imagesProcessed}`;

  return {
    mode: "demo",
    batchId,
    startedAt,
    completedAt: new Date(BASE_TIMESTAMP + 42 * 60_000).toISOString(),
    summary,
    detections,
    errors: [{ imageId: FAILED_IMAGE.id, message: FAILED_IMAGE.message }],
    duplicates: [],
    simulated: true,
    observationsCreated: DEMO_TOTALS.verifiedTigers,
    alertsCreated: DEMO_TOTALS.alerts,
  };
}

/** Simulated alerts shown in the demo results (fixed, deterministic). */
export function demoAlerts(): {
  type: string;
  tigerId: string;
  tigerName: string;
  cameraId: string;
  stationName: string;
  detail: string;
}[] {
  return [
    {
      type: "Range expansion",
      tigerId: "T-001",
      tigerName: "Collarwali",
      cameraId: "CAM-21",
      stationName: "Buffer: Western Corridor",
      detail: "Latest observation 6.7 km outside the estimated historical activity range.",
    },
    {
      type: "Village proximity",
      tigerId: "T-001",
      tigerName: "Collarwali",
      cameraId: "CAM-26",
      stationName: "Village Fringe: West Settlement",
      detail: "Detected at a village-adjacent station — immediate field verification recommended.",
    },
    {
      type: "Range expansion",
      tigerId: "T-003",
      tigerName: "Patdev",
      cameraId: "CAM-19",
      stationName: "Buffer: Pench River",
      detail: "Recent observation 4.2 km outside the historical activity boundary.",
    },
    {
      type: "Village proximity",
      tigerId: "T-005",
      tigerName: "L. Mark",
      cameraId: "CAM-28",
      stationName: "Village Fringe: River Hamlet",
      detail: "Frequent captures near settlement edge — livestock-conflict watch.",
    },
    {
      type: "Unusual station",
      tigerId: "T-002",
      tigerName: "Langdi",
      cameraId: "CAM-13",
      stationName: "East Core Corridor",
      detail: "Detected at a station never previously used by this individual.",
    },
    {
      type: "Prolonged absence",
      tigerId: "T-006",
      tigerName: "Bijamatta",
      cameraId: "CAM-07",
      stationName: "Central Ridge",
      detail: "No confirmed capture in 19 days — possible territory shift.",
    },
  ];
}
