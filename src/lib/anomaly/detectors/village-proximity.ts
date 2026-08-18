import type { DetectorContext, DetectorFinding } from "./types";

const DAY_MS = 86_400_000;

/**
 * Movement into or toward buffer / village-adjacent stations — two rules:
 *
 *   1. VILLAGE PROXIMITY (standing): the tiger has captures at
 *      village-adjacent stations (count threshold). Critical monitoring
 *      alert — a prediction of conflict, never.
 *   2. BUFFER INTRUSION (change vs history): a tiger whose ESTABLISHED
 *      history never included the buffer is now captured at buffer-zone
 *      stations. Movement toward the boundary of its known range is a
 *      behavioral signal, distinct from routine buffer presence.
 *
 * Both fire one alert; the trigger reports whichever rule fired.
 */
export function detectVillageProximity(ctx: DetectorContext): DetectorFinding {
  const { tiger, mine, stationById, now, cfg } = ctx;
  const cutoff = new Date(now.getTime() - cfg.recentWindowDays * DAY_MS).toISOString();
  // The tiger's established history — captures BEFORE the recent window.
  const historical = mine.filter((o) => o.timestamp < cutoff);

  const notDetected: DetectorFinding = {
    detected: false,
    type: "village_proximity",
    baseSeverity: "critical",
    weight: cfg.scoreWeights.village_proximity,
    explanation: "",
    evidence: [],
    payload: null,
  };

  // Rule 1 — village proximity. Only RECENT village captures count: a
  // tiger that visited a village-adjacent station months ago gets no
  // alert today. The trigger must reflect movement NOW, not history.
  const villageObs = mine.filter(
    (o) =>
      o.timestamp >= cutoff &&
      stationById.get(o.cameraId)?.nearVillage === true,
  );
  const villageCount = villageObs.length;
  // Historical baseline: did this tiger routinely use village stations
  // BEFORE the recent window? Routine residents get a monitoring note,
  // not a "new movement toward the village" reading.
  const historicalVillage = historical.filter(
    (o) => stationById.get(o.cameraId)?.nearVillage === true,
  ).length;

  // Rule 2 — buffer intrusion as change vs history.
  const historicalZones = new Set(
    historical.map((o) => stationById.get(o.cameraId)?.zone).filter(Boolean),
  );
  const historicallyOutsideBuffer =
    historical.length >= cfg.minHistoricalObservations &&
    ![...historicalZones].some((z) => z?.toLowerCase().includes("buffer"));
  const bufferObs = mine.filter(
    (o) =>
      o.timestamp >= cutoff &&
      stationById.get(o.cameraId)?.nearVillage !== true &&
      stationById.get(o.cameraId)?.zone?.toLowerCase().includes("buffer") === true,
  );
  const bufferCount = historicallyOutsideBuffer ? bufferObs.length : 0;

  const villageFired = villageCount >= cfg.villageProximityMinCaptures;
  const bufferFired = bufferCount >= cfg.bufferProximityMinCaptures;
  if (!villageFired && !bufferFired) return notDetected;

  const evidence: string[] = [];
  if (villageFired) {
    const station = stationById.get(villageObs[villageObs.length - 1].cameraId)!;
    evidence.push(
      `Station ${station.id} (${station.name}) is village-adjacent`,
      `Zone: ${station.zone}`,
      `Village-adjacent captures (recent ${cfg.recentWindowDays} days): ${villageCount}`,
      historicalVillage > 0
        ? `Historical baseline: village-fringe captures in this tiger's established history (${historicalVillage}) — monitoring, not necessarily new movement`
        : `Historical baseline: no village-fringe captures before the recent window — this is NEW movement toward the settlement boundary`,
      "Monitoring alert — not a prediction of conflict or attack",
    );
  }
  if (bufferFired) {
    const station = stationById.get(bufferObs[bufferObs.length - 1].cameraId)!;
    evidence.push(
      `First movement into the buffer: ${bufferObs.length} capture(s) at buffer-zone station ${station.id} (${station.name})`,
      `Historical zones: ${[...historicalZones].join(", ") || "none"}`,
      "Buffer presence is not risk — it flags movement toward the boundary of the established range",
    );
  }

  const severity: DetectorFinding["baseSeverity"] = villageFired ? "critical" : "high";
  const triggerObs = villageFired
    ? villageObs[villageObs.length - 1]
    : bufferObs[bufferObs.length - 1];
  const station = stationById.get(triggerObs.cameraId)!;

  return {
    detected: true,
    type: "village_proximity",
    baseSeverity: severity,
    weight: cfg.scoreWeights.village_proximity,
    explanation: villageFired
      ? `${tiger.id} was observed near a settlement boundary (${station.name}). This is a monitoring alert — it flags proximity for field verification and does not predict any human-wildlife conflict.`
      : `${tiger.id}, whose established history was outside the buffer, was captured at buffer-zone station ${station.name}. Movement toward the boundary of its known range — flagged for observation, not alarm.`,
    evidence,
    payload: {
      tigerId: tiger.id,
      type: "village_proximity",
      description: villageFired
        ? `${tiger.id} detected at village-adjacent station ${triggerObs.cameraId} (${station.name}) — immediate field verification recommended.`
        : `${tiger.id} detected at buffer-zone station ${triggerObs.cameraId} (${station.name}) — a new zone for this individual.`,
      timestamp: triggerObs.timestamp,
      confidence: triggerObs.visualSimilarity ?? (villageFired ? 0.9 : 0.7),
      relatedObservationId: triggerObs.id,
      stationId: triggerObs.cameraId,
      location: { latitude: station.latitude, longitude: station.longitude },
      // Explainable trigger: the count that fired the rule vs its
      // configurable prototype threshold.
      trigger: villageFired
        ? {
            observed: villageCount,
            threshold: cfg.villageProximityMinCaptures,
            unit: "captures",
            label: "Village-adjacent captures",
          }
        : {
            observed: bufferCount,
            threshold: cfg.bufferProximityMinCaptures,
            unit: "captures",
            label: "Buffer-zone captures",
          },
    },
  };
}
