import type { DetectorContext, DetectorFinding } from "./types";

const DAY_MS = 86_400_000;

/** Median consecutive gap between this tiger's observations (days), if any. */
function medianGapDays(mine: DetectorContext["mine"]): number | null {
  const gaps: number[] = [];
  for (let i = 1; i < mine.length; i++) {
    gaps.push(
      (new Date(mine[i].timestamp).getTime() - new Date(mine[i - 1].timestamp).getTime()) /
        DAY_MS,
    );
  }
  if (gaps.length === 0) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Prolonged absence: a PREVIOUSLY REGULAR individual has not been
 * detected within its typical observation interval. Absence from camera
 * traps is NEVER interpreted as death, poaching or migration — the
 * explanation states this explicitly.
 *
 * Regularity gate (the "previously regular" requirement): a tiger that
 * was never established in the survey (too few captures) or was only
 * ever captured at long, irregular intervals is NOT flagged — its
 * absence is the norm, not a deviation.
 */
export function detectProlongedAbsence(ctx: DetectorContext): DetectorFinding {
  const { tiger, mine, stationById, now, cfg, surveyLastActive } = ctx;
  const notDetected: DetectorFinding = {
    detected: false,
    type: "prolonged_absence",
    baseSeverity: "medium",
    weight: cfg.scoreWeights.prolonged_absence,
    explanation: "",
    evidence: [],
    payload: null,
  };

  if (tiger.status !== "active") return notDetected;

  const daysSince = (now.getTime() - new Date(tiger.lastSeen).getTime()) / DAY_MS;
  if (daysSince < cfg.absenceDays) return notDetected;

  // SURVEY-EFFORT GATE: a tiger's absence only means something if the
  // camera network itself kept recording. If NO observation (any tiger,
  // any station) exists after this individual's LAST CAPTURE, the survey
  // went quiet at the same moment — that is INSUFFICIENT DATA, not
  // "tiger absent".
  const lastCaptureTs = mine[mine.length - 1]?.timestamp ?? tiger.lastSeen;
  if (surveyLastActive === null || surveyLastActive <= lastCaptureTs) {
    return {
      ...notDetected,
      explanation: `${tiger.id} has not been captured for ${Math.floor(daysSince)} days, but the camera network itself recorded nothing after ${new Date(lastCaptureTs).toLocaleDateString()} — survey coverage is insufficient to judge absence. Marked INSUFFICIENT DATA, not an absence alert.`,
    };
  }

  // "Previously regular": an established history captured at intervals
  // well inside the absence threshold.
  const typical = medianGapDays(mine);
  if (mine.length < cfg.minHistoricalObservations) return notDetected;
  if (typical === null || typical >= cfg.absenceDays) return notDetected;
  const lastStation = mine[mine.length - 1]
    ? stationById.get(mine[mine.length - 1].cameraId)
    : undefined;
  const lastDate = new Date(tiger.lastSeen).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });

  return {
    detected: true,
    type: "prolonged_absence",
    baseSeverity: daysSince >= cfg.absenceHighDays ? "high" : "medium",
    weight: cfg.scoreWeights.prolonged_absence,
    explanation: `${tiger.id} has not been detected within its typical observation interval. Absence from camera traps does not necessarily indicate physical absence from the forest — it requires verification, not conclusions.`,
    evidence: [
      `Last confirmed capture: ${lastDate}`,
      `Days since last capture: ${Math.floor(daysSince)}`,
      typical !== null
        ? `Typical observation interval: ${typical.toFixed(1)} days`
        : "Typical observation interval: not established",
      "No camera-trap detection recorded during the expected interval",
      // The network kept recording (surveyLastActive is AFTER the tiger's
      // last capture, guaranteed by the coverage gate above) — so this
      // absence is not a survey artefact.
      "Survey coverage: cameras kept recording reserve-wide during the gap",
    ],
    payload: {
      tigerId: tiger.id,
      type: "prolonged_absence",
      description: `${tiger.id} not detected since ${lastDate} (${Math.floor(daysSince)} days). Unusual absence — requires verification.`,
      timestamp: now.toISOString(),
      confidence: 0.8,
      location: lastStation
        ? { latitude: lastStation.latitude, longitude: lastStation.longitude }
        : undefined,
      // Explainable trigger: elapsed days vs the configurable absence
      // threshold. Absence is NEVER interpreted as death or poaching.
      trigger: {
        observed: daysSince,
        threshold: cfg.absenceDays,
        unit: "days",
        label: "Days since last capture",
      },
    },
  };
}
