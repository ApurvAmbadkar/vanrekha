import { distanceKm } from "@/lib/utils/geo";
import type { DetectorContext, DetectorFinding } from "./types";

/** Median of a numeric array (null when empty). */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Unusual movement: the displacement of the most recent observation pair
 * is much larger than the tiger's typical consecutive displacement.
 * A configurable PROTOTYPE rule — it reports a large observed step, not
 * that the tiger is "running" or "migrating" (no temporal data supports
 * that interpretation).
 */
export function detectUnusualMovement(ctx: DetectorContext): DetectorFinding {
  const { tiger, mine, stationById, cfg } = ctx;
  const notDetected: DetectorFinding = {
    detected: false,
    type: "unusual_movement",
    baseSeverity: "low",
    weight: cfg.scoreWeights.unusual_movement,
    explanation: "",
    evidence: [],
    payload: null,
  };

  if (mine.length < 2) return notDetected;

  const gaps: number[] = [];
  for (let i = 1; i < mine.length; i++) {
    gaps.push(
      distanceKm(
        { lat: mine[i - 1].latitude, lng: mine[i - 1].longitude },
        { lat: mine[i].latitude, lng: mine[i].longitude },
      ),
    );
  }
  if (gaps.length < cfg.movementMinGaps) return notDetected;

  const latest = gaps[gaps.length - 1];
  const typical = median(gaps.slice(0, gaps.length - 1));
  if (typical === null || typical < cfg.movementMinTypicalKm) return notDetected;
  if (latest < typical * cfg.movementDeviationFactor) return notDetected;

  const deviationPct = Math.round(((latest - typical) / typical) * 100);
  const latestObs = mine[mine.length - 1];
  const station = stationById.get(latestObs.cameraId);

  return {
    detected: true,
    type: "unusual_movement",
    baseSeverity: "low",
    weight: cfg.scoreWeights.unusual_movement,
    explanation: `The most recent step between consecutive observations (${latest.toFixed(1)} km) is unusually large relative to ${tiger.id}'s typical consecutive displacement (${typical.toFixed(1)} km). This reports a large observed movement step — it does not imply the tiger is running or migrating.`,
    evidence: [
      `Recent displacement: ${latest.toFixed(1)} km`,
      `Typical displacement: ${typical.toFixed(1)} km`,
      `Deviation: +${deviationPct}%`,
      `Prototype rule: displacement ≥ ${cfg.movementDeviationFactor}× the typical step`,
    ],
    payload: {
      tigerId: tiger.id,
      type: "unusual_movement",
      description: `${tiger.id} made an unusually large movement step (${latest.toFixed(1)} km vs a typical ${typical.toFixed(1)} km between captures).`,
      timestamp: latestObs.timestamp,
      confidence: Math.min(0.9, 0.6 + Math.min(1, (latest - typical) / typical) * 0.25),
      relatedObservationId: latestObs.id,
      stationId: latestObs.cameraId,
      location: station
        ? { latitude: station.latitude, longitude: station.longitude }
        : { latitude: latestObs.latitude, longitude: latestObs.longitude },
      // Explainable trigger: the observed step vs the EFFECTIVE prototype
      // threshold (typical × deviation factor).
      trigger: {
        observed: latest,
        threshold: typical * cfg.movementDeviationFactor,
        unit: "km",
        label: "Recent displacement",
      },
    },
  };
}
