import type { CameraStation } from "@/lib/types";
import {
  activityCentroid,
  bboxOf,
  distanceKm,
  distanceToBBoxKm,
} from "@/lib/utils/geo";
import {
  stationIsNewlyInstalled,
  surveyEffortNote,
} from "./survey";
import type { DetectorContext, DetectorFinding } from "./types";

const DAY_MS = 86_400_000;

/**
 * Zone of a station → centroid-shift threshold key. A tiger whose
 * established range sits in the core gets the (denser-grid) core
 * threshold; a buffer-range tiger gets the larger buffer threshold,
 * where camera spacing alone produces more centroid noise.
 */
function zoneKey(zone: string | undefined): "core" | "buffer" | "village" {
  const z = (zone ?? "").toLowerCase();
  if (z.includes("buffer")) return "buffer";
  if (z.includes("village")) return "village";
  return "core";
}

/** The zone that dominates a tiger's ESTABLISHED (historical) range. */
function historicalZone(
  mine: DetectorContext["mine"],
  stationById: Map<string, CameraStation>,
  cutoff: string,
): "core" | "buffer" | "village" {
  const counts = new Map<"core" | "buffer" | "village", number>();
  for (const o of mine) {
    if (o.timestamp >= cutoff) continue;
    const station = stationById.get(o.cameraId);
    const key = zoneKey(station?.zone);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: "core" | "buffer" | "village" = "core";
  let bestCount = -1;
  for (const [key, count] of counts) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Range shift — a comparison of the tiger's RECENT activity against its
 * ESTABLISHED history, on two signals:
 *
 *   1. CENTROID DISPLACEMENT: the distance between the recent-window
 *      activity centroid and the historical centroid, measured against a
 *      threshold that depends on the zone of the tiger's established
 *      range (core ≈ 2.5 km, buffer 5 km — prototype values, see config).
 *   2. RANGE-BOUNDARY EXIT: the farthest recent sighting outside the
 *      historical bounding box (the classic rule).
 *
 * Survey-effort discrimination: if every outside signal comes from a
 * station that was newly activated around the capture (a new camera),
 * the apparent shift is survey coverage, NOT tiger movement — the alert
 * is suppressed, never reported as behavioral change.
 */
export function detectRangeShift(ctx: DetectorContext): DetectorFinding {
  const { tiger, mine, stationById, now, cfg } = ctx;
  const cutoff = new Date(now.getTime() - cfg.recentWindowDays * DAY_MS).toISOString();

  const historical = mine.filter((o) => o.timestamp < cutoff);
  const recent = mine.filter((o) => o.timestamp >= cutoff);
  const notDetected: DetectorFinding = {
    detected: false,
    type: "range_shift",
    baseSeverity: "medium",
    weight: cfg.scoreWeights.range_shift,
    explanation: "",
    evidence: [],
    payload: null,
  };

  if (historical.length < cfg.minHistoricalObservations || recent.length === 0) {
    return notDetected;
  }

  // Signal 1 — centroid displacement (zone-thresholded).
  const histCentroid = activityCentroid(
    historical.map((o) => ({ lat: o.latitude, lng: o.longitude })),
  );
  const recentCentroid = activityCentroid(
    recent.map((o) => ({ lat: o.latitude, lng: o.longitude })),
  );
  const zone = historicalZone(historical, stationById, cutoff);
  const zoneThreshold = cfg.centroidShiftThresholdKm[zone];
  const centroidShiftKm =
    histCentroid && recentCentroid
      ? distanceKm(histCentroid, recentCentroid)
      : 0;

  // Signal 2 — farthest recent sighting outside the historical bbox.
  const bbox = bboxOf(historical.map((o) => ({ lat: o.latitude, lng: o.longitude })));
  let maxDist = 0;
  let farthestObs: (typeof recent)[number] | null = null;
  if (bbox) {
    for (const obs of recent) {
      const dist = distanceToBBoxKm({ lat: obs.latitude, lng: obs.longitude }, bbox);
      if (dist > maxDist) {
        maxDist = dist;
        farthestObs = obs;
      }
    }
  }

  const centroidFired = centroidShiftKm >= zoneThreshold;
  const bboxFired = maxDist >= cfg.rangeBufferKm;

  // Survey-effort gate: outside signals that all come from newly
  // installed cameras are coverage, not movement.
  const outsideSightings = recent.filter((o) => {
    if (!bbox) return false;
    return distanceToBBoxKm({ lat: o.latitude, lng: o.longitude }, bbox) > 0;
  });
  const outsideAtNewStations =
    outsideSightings.length > 0 &&
    outsideSightings.every((o) =>
      stationIsNewlyInstalled(o.cameraId, o.timestamp, ctx),
    );
  if (outsideAtNewStations) {
    // The only evidence of a range change is a newly installed camera —
    // explicitly NOT reported as movement deviation.
    return notDetected;
  }

  if (!centroidFired && !bboxFired) return notDetected;

  const historicalStations = new Set(historical.map((o) => o.cameraId));
  const evidence = [
    `${historical.length} previous observations at ${historicalStations.size} station(s)`,
    `Recent activity centroid ${recentCentroid ? `${recentCentroid.lat.toFixed(4)}, ${recentCentroid.lng.toFixed(4)}` : "—"} vs historical ${histCentroid ? `${histCentroid.lat.toFixed(4)}, ${histCentroid.lng.toFixed(4)}` : "—"}`,
    `Centroid displacement: ${centroidShiftKm.toFixed(1)} km (${zone}-zone threshold ${zoneThreshold.toFixed(1)} km)`,
    `Farthest recent sighting ${maxDist.toFixed(1)} km outside the historical activity area`,
  ];
  // Survey-effort annotation: some (not all) outside signals are at new
  // cameras — flagged so staff weigh it, but genuine movement remains.
  const newStationOutside = outsideSightings.filter((o) =>
    stationIsNewlyInstalled(o.cameraId, o.timestamp, ctx),
  );
  if (newStationOutside.length > 0) {
    evidence.push(surveyEffortNote(newStationOutside[0].cameraId, ctx));
  }

  const dominant = centroidFired ? "centroid" : "bbox";
  const trigger =
    dominant === "centroid"
      ? {
          observed: round1(centroidShiftKm),
          threshold: zoneThreshold,
          unit: "km",
          label: "Range centroid displacement",
        }
      : {
          observed: round1(maxDist),
          threshold: cfg.rangeBufferKm,
          unit: "km",
          label: "Observed displacement",
        };

  const triggerObs = farthestObs ?? recent[recent.length - 1];
  return {
    detected: true,
    type: "range_shift",
    baseSeverity:
      (dominant === "centroid" ? centroidShiftKm : maxDist) >= cfg.rangeShiftHighKm
        ? "high"
        : "medium",
    weight: cfg.scoreWeights.range_shift,
    explanation:
      `${tiger.id}'s recent activity centroid moved ${centroidShiftKm.toFixed(1)} km from its established activity area (${zone}-zone threshold ${zoneThreshold.toFixed(1)} km), with sightings up to ${maxDist.toFixed(1)} km outside the previously observed range. ` +
      `This flags a possible movement beyond the historical range — it does not claim a permanent territory change.`,
    evidence,
    payload: {
      tigerId: tiger.id,
      type: "range_shift",
      description: `${tiger.id} shifted its activity centroid by ${centroidShiftKm.toFixed(1)} km (threshold ${zoneThreshold.toFixed(1)} km in the ${zone} zone) — recent sighting up to ${maxDist.toFixed(1)} km outside its established area (${triggerObs.cameraId}).`,
      timestamp: triggerObs.timestamp,
      confidence: confidenceFor(centroidShiftKm, maxDist),
      relatedObservationId: triggerObs.id,
      stationId: triggerObs.cameraId,
      location: {
        latitude: triggerObs.latitude,
        longitude: triggerObs.longitude,
      },
      // Explainable trigger: the measured displacement vs the zone-aware
      // PROTOTYPE threshold it exceeded.
      trigger,
    },
  };
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function confidenceFor(centroidKm: number, maxDistKm: number): number {
  const signal = Math.max(centroidKm, maxDistKm);
  // Both signals beyond their thresholds → high confidence; a single
  // borderline signal stays mid-range. Prototype formula.
  return Math.min(0.95, Math.max(0.55, 0.55 + signal * 0.05));
}
