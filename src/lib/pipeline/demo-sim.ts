/**
 * Deterministic DEMO analysis for the /analyze page.
 *
 * This is NOT an AI model. It generates a stable, hash-seeded result so
 * the UI workflow (upload → verdict → identification) can be demonstrated
 * without the inference service. It is ALWAYS labeled SIMULATED DEMO
 * RESULT in the UI, the engine is "demo", and saving/dedup paths are
 * disabled for demo results — a simulated outcome can never become a
 * real observation or be mistaken for real model output.
 */
import { contentHash, imageIdFromHash } from "@/lib/batch/dedup";

/** The demo tigers the simulation can "identify" (stable order). */
const DEMO_TIGERS = ["T-001", "T-002", "T-003", "T-004"] as const;

/** True when a result came from this deterministic simulation. */
export interface DemoAnalysisResult {
  engine: "demo";
  simulated: true;
  fileName: string;
  imageHash: string;
  imageId: string;
  sizeBytes: number;
  analyzedAt: string;
  verdict: "tiger" | "none";
  tigerScore: number;
  tigerRank: number | null;
  margin: number | null;
  top: Array<{ label: string; score: number }>;
  model: string;
  quality: { usable: boolean; qualityScore: number; reason: string };
  tigerCount: number;
  identification: {
    bestMatch: string | null;
    similarity: number;
    candidates: Array<{ tigerId: string; similarity: number }>;
    status: "confident" | "possible" | "unknown";
  };
  identificationByDetection: Array<unknown>;
  detections: Array<unknown>;
}

/** A stable pseudo-random integer in [0, n) derived from the hash. */
function pick(hash: string, salt: string, n: number): number {
  let acc = 2166136261; // FNV-1a
  const key = `${salt}:${hash}`;
  for (let i = 0; i < key.length; i++) {
    acc ^= key.charCodeAt(i);
    acc = Math.imul(acc, 16777619);
  }
  return Math.abs(acc) % n;
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

/**
 * Deterministic simulated analysis — identical bytes always produce the
 * identical result (hash-seeded, no randomness).
 */
export function simulateDemoAnalysis(
  buffer: Buffer,
  fileName: string,
): DemoAnalysisResult {
  const hash = contentHash(buffer);
  const analyzedAt = new Date().toISOString();

  const tigerRoll = pick(hash, "verdict", 10); // 0-9
  const verdict: DemoAnalysisResult["verdict"] = tigerRoll < 8 ? "tiger" : "none";
  const tigerCount = verdict === "tiger" ? 1 + pick(hash, "count", 2) : 0; // 1-2

  const tigerScore = round2(0.72 + pick(hash, "score", 28) / 100); // 0.72-0.99
  const tigerIdx = pick(hash, "tiger", DEMO_TIGERS.length);
  const similarity = round2(0.78 + pick(hash, "sim", 20) / 100); // 0.78-0.97
  const status: DemoAnalysisResult["identification"]["status"] =
    similarity >= 0.8 ? "confident" : "possible";

  return {
    engine: "demo",
    simulated: true,
    fileName,
    imageHash: hash,
    imageId: imageIdFromHash(hash),
    sizeBytes: buffer.byteLength,
    analyzedAt,
    verdict,
    tigerScore: verdict === "tiger" ? tigerScore : 0,
    tigerRank: verdict === "tiger" ? 1 : null,
    margin: verdict === "tiger" ? round2(1.4 + pick(hash, "margin", 60) / 100) : null,
    top: verdict === "tiger"
      ? [
          { label: "panthera-tigris", score: tigerScore },
          { label: "panthera-pardus", score: round2(tigerScore / 3) },
        ]
      : [],
    model: "SIMULATED DEMO (no real models ran)",
    quality: { usable: true, qualityScore: 1, reason: "ok" },
    tigerCount,
    identification: verdict === "tiger"
      ? {
          bestMatch: status === "confident" ? DEMO_TIGERS[tigerIdx] : DEMO_TIGERS[tigerIdx],
          similarity,
          candidates: [
            { tigerId: DEMO_TIGERS[tigerIdx], similarity },
            {
              tigerId: DEMO_TIGERS[(tigerIdx + 1) % DEMO_TIGERS.length],
              similarity: round2(similarity - 0.18),
            },
          ],
          status,
        }
      : {
          bestMatch: null,
          similarity: 0,
          candidates: [],
          status: "unknown",
        },
    identificationByDetection: [],
    detections: [],
  };
}
