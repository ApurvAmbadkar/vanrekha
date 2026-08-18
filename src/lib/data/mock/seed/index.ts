import { detectAnomalies } from "@/lib/anomaly/engine";
import type { Alert, CameraStation, Observation, Tiger } from "@/lib/types";
import type { ReviewRecord } from "@/lib/types/review";
import { loadMockStore } from "../mock-store";
import { buildDataset } from "./dataset";

export { buildDataset } from "./dataset";

/**
 * Seed time — pinned to the dataset's timeline (mid-Aug 2026) so the
 * anomaly engine's "recent" windows match the story events.
 */
const SEED_NOW = new Date("2026-08-16T12:00:00Z");

/**
 * A couple of manually-managed examples so the feed also shows
 * non-open statuses (acknowledged / resolved) in the demo.
 */
const MANUAL_ALERTS: Alert[] = [
  {
    id: "ALR-M1",
    tigerId: "T-004",
    type: "range_shift",
    severity: "low",
    description: "Minor movement into the south-eastern buffer zone.",
    timestamp: "2026-08-05T08:00:00Z",
    confidence: 0.62,
    status: "acknowledged",
    stationId: "CAM-24",
  },
  {
    id: "ALR-M2",
    tigerId: "T-005",
    type: "prolonged_absence",
    severity: "low",
    description: "Six-day absence resolved after re-sighting at CAM-15.",
    timestamp: "2026-07-28T10:00:00Z",
    confidence: 0.6,
    status: "resolved",
    stationId: "CAM-15",
  },
];

/**
 * The full deterministic demo dataset, ready to persist anywhere:
 * tigers, stations, observations, engine-derived alerts and the review
 * audit trail. Shared by the in-memory mock store and the Supabase
 * seeder (scripts/seed-supabase.ts) so both backends tell the same story.
 */
export interface SeededData {
  tigers: Tiger[];
  stations: CameraStation[];
  observations: Observation[];
  alerts: Alert[];
  reviews: ReviewRecord[];
}

/**
 * Build the seeded dataset.
 *
 * Alerts are NOT hand-written: they are derived by running the anomaly
 * engine over the seeded observation history, so the dashboard story is
 * exactly what the engine detects. Safe to call repeatedly: it returns
 * a fresh, deterministic dataset every time.
 */
export function buildSeededData(): SeededData {
  const dataset = buildDataset();

  const engineAlerts = detectAnomalies(
    {
      tigers: dataset.tigers,
      stations: dataset.stations,
      observations: dataset.observations,
      existingAlerts: [],
    },
    SEED_NOW,
  );

  const { observations, reviews } = seedReviewHistory(dataset);

  return {
    tigers: dataset.tigers,
    stations: dataset.stations,
    observations,
    alerts: [...engineAlerts, ...ingestReviewAlerts(dataset), ...MANUAL_ALERTS],
    reviews,
  };
}

/**
 * Populate the in-memory store with the deterministic demo dataset.
 * Safe to call repeatedly (e.g. on hot reload): it replaces all data.
 */

/**
 * Ingest-time alerts for seeded observations that already needed human
 * review — mirrors what the processing pipeline raises at ingest for
 * low-confidence matches.
 */
function ingestReviewAlerts(dataset: ReturnType<typeof buildDataset>): Alert[] {
  return dataset.observations
    .filter((o) => o.reviewRequired)
    .map((o) => ({
      id: `ALR-ING-${o.id}`,
      tigerId: o.tigerId,
      type: "low_confidence_match" as const,
      severity: "medium" as const,
      description: `Low-similarity match (${Math.round((o.visualSimilarity ?? 0) * 100)}%) for ${o.tigerId ?? "an unidentified capture"} — human review required.`,
      timestamp: o.timestamp,
      confidence: o.visualSimilarity ?? 0.5,
      status: "open" as const,
      relatedObservationId: o.id,
      stationId: o.cameraId,
    }));
}

/**
 * Seed the append-only decision history for observations that were
 * auto-confirmed at ingest (reviewed, no human in the loop). These give
 * the demo /review page a real audit trail to show: each record keeps
 * the AI's prediction, the (simulated) human decision, and the reviewer
 * identity.
 */
function seedReviewHistory(
  dataset: ReturnType<typeof buildDataset>,
): { observations: typeof dataset.observations; reviews: ReviewRecord[] } {
  const reviewed = dataset.observations
    .filter((o) => o.reviewed && o.tigerId !== null)
    .map((o) => ({ ...o, humanReviewed: true }));
  const reviewedIds = new Set(reviewed.map((o) => o.id));
  // Mark ONLY the human-reviewed records — every other observation
  // (non-tigers, review-flagged OBS-S08, …) passes through untouched.
  const observations = dataset.observations.map((o) =>
    reviewedIds.has(o.id) ? { ...o, humanReviewed: true } : o,
  );
  const reviews: ReviewRecord[] = reviewed.map((o, i) => ({
    id: `REV-S${String(i + 1).padStart(3, "0")}`,
    observationId: o.id,
    detectionId: o.detectionId ?? null,
    originalAiTigerId: o.aiBestMatch ?? o.tigerId,
    originalAiSimilarity: o.visualSimilarity ?? null,
    originalAiStatus: o.aiStatus ?? null,
    // Auto-confirmed captures are logged as simulated CONFIRM decisions.
    humanAction: "CONFIRM",
    humanSelectedTigerId: o.tigerId,
    finalStatus: "confirmed",
    reviewTimestamp: o.timestamp,
    reviewerId: "demo-reviewer",
    reason: "Auto-confirmed at ingest (similarity above threshold) — simulated record.",
  }));
  return { observations, reviews };
}

export function seedStore(): void {
  loadMockStore(buildSeededData());
}
