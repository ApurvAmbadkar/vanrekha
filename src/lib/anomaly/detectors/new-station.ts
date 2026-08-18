import { stationIsNewlyInstalled, surveyEffortNote } from "./survey";
import type { DetectorContext, DetectorFinding } from "./types";

const DAY_MS = 86_400_000;

/**
 * New camera station: a tiger appears at a station where it has never
 * previously been observed. A routine, low-severity monitoring signal —
 * not every new station is dangerous. Only stations first used within
 * the recent window are flagged (early history shouldn't flood the feed).
 *
 * SURVEY-EFFORT DISCRIMINATION: a tiger appearing at a station BECAUSE A
 * NEW CAMERA WAS INSTALLED THERE is not a movement deviation. Stations
 * that were newly activated within the grace window (see survey.ts) are
 * skipped — their arrivals are coverage growth, not behavior change.
 */
export function detectNewStation(ctx: DetectorContext): DetectorFinding {
  const { tiger, mine, stationById, now, cfg } = ctx;
  const cutoff = new Date(now.getTime() - cfg.recentWindowDays * DAY_MS).toISOString();

  const notDetected: DetectorFinding = {
    detected: false,
    type: "new_station",
    baseSeverity: "low",
    weight: cfg.scoreWeights.new_station,
    explanation: "",
    evidence: [],
    payload: null,
  };

  const seen = new Set<string>();
  const skippedNewStations: string[] = [];
  for (const obs of mine) {
    const station = stationById.get(obs.cameraId);
    if (!station) continue;
    if (seen.has(obs.cameraId)) continue;
    seen.add(obs.cameraId);
    if (obs.timestamp < cutoff) continue;

    // The tiger's first-ever use of this station, within the recent
    // window — but only a genuine behavioral signal if the station was
    // already part of the network (not a brand-new camera).
    if (stationIsNewlyInstalled(obs.cameraId, obs.timestamp, ctx)) {
      skippedNewStations.push(obs.cameraId);
      continue;
    }

    return {
      detected: true,
      type: "new_station",
      baseSeverity: "low",
      weight: cfg.scoreWeights.new_station,
      explanation:
        `${tiger.id} was detected at an established camera station not previously associated with this individual. ` +
        `Routine monitoring signal — a single new-station capture is not cause for alarm.` +
        (skippedNewStations.length > 0
          ? ` (${skippedNewStations.length} newly installed station(s) were excluded as survey coverage.)`
          : ""),
      evidence: [
        `First observation at ${station.id} (${station.name})`,
        `Zone: ${station.zone}`,
        `Previous stations for ${tiger.id}: ${[...seen].filter((s) => s !== obs.cameraId).join(", ") || "none"}`,
        `Station established (first observation predates the ${cfg.stationActivationGraceDays}-day activation window)`,
      ],
      payload: {
        tigerId: tiger.id,
        type: "new_station",
        description: `${tiger.id} detected at previously unused station ${obs.cameraId} (${station.name}).`,
        timestamp: obs.timestamp,
        confidence: obs.visualSimilarity ?? 0.8,
        relatedObservationId: obs.id,
        stationId: obs.cameraId,
        location: { latitude: station.latitude, longitude: station.longitude },
      },
    };
  }

  if (skippedNewStations.length > 0) {
    // Only "new" stations were newly installed cameras — the arrivals
    // are survey coverage, explicitly not reported as movement.
    notDetected.explanation = `${tiger.id}'s first captures at ${skippedNewStations.join(", ")} are at newly installed cameras — survey coverage, not a movement deviation (${surveyEffortNote(skippedNewStations[0], ctx)}).`;
  }
  return notDetected;
}
