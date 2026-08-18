/**
 * Anomaly-detection thresholds (statistical/geospatial logic — no LLM).
 *
 * Prototype values, not scientifically validated tiger-territory or
 * risk thresholds — clearly labeled as such in the UI and in alert
 * explanations. All tunable per engine instance AND via environment
 * variables (readAnomalyConfigFromEnv) so deployments can adjust them
 * without code changes.
 */
export interface AnomalyConfig {
  /** A tiger with no sightings for this many days is flagged as absent. */
  absenceDays: number;
  /** Absence beyond this many days escalates severity to high. */
  absenceHighDays: number;
  /** "Recent" observations are those within this many days of `now`. */
  recentWindowDays: number;
  /** Minimum historical observations needed to establish a home range. */
  minHistoricalObservations: number;
  /**
   * Recent sightings farther than this distance (km) outside the
   * historical bounding box trigger a range-shift alert.
   */
  rangeBufferKm: number;
  /** Range shift beyond this distance (km) escalates severity to high. */
  rangeShiftHighKm: number;
  /**
   * Prototype movement rule: a consecutive displacement at least this
   * many times larger than the tiger's typical consecutive displacement
   * is flagged as unusual movement. NOT a validated movement threshold.
   */
  movementDeviationFactor: number;
  /** Consecutive observation gaps needed to establish "typical" movement. */
  movementMinGaps: number;
  /** Minimum typical displacement (km) below which the rule stays quiet. */
  movementMinTypicalKm: number;
  /**
   * Village proximity fires once a tiger has at least this many captures
   * at village-adjacent stations (prototype count threshold).
   */
  villageProximityMinCaptures: number;
  /**
   * "Movement into the buffer": fires once a tiger with a history
   * outside the buffer has at least this many captures at buffer-zone
   * stations (prototype count threshold).
   */
  bufferProximityMinCaptures: number;
  /**
   * Range-centroid-shift threshold (km) per zone of the tiger's
   * ESTABLISHED range — a shift of the recent-window activity centroid
   * beyond this distance is flagged. Prototype values mirroring the
   * requirement: ~2.5 km in the core (≈ the radius of a typical 15–20
   * km² core range) and 5 km in the buffer (sparser grid → larger
   * noise floor). NOT validated territory boundaries.
   */
  centroidShiftThresholdKm: { core: number; buffer: number; village: number };
  /**
   * A station whose first-ever observation is within this many days of a
   * sighting is treated as newly installed — signals that depend only on
   * sightings at such stations are survey-coverage artefacts, not
   * behavioral change.
   */
  stationActivationGraceDays: number;
  /**
   * Anomaly-score contributions (0–100) per detector — prototype
   * monitoring-priority weights, NOT probabilities of harm. Bands:
   * 0–29 NORMAL · 30–49 LOW · 50–69 MEDIUM · 70–84 HIGH · 85–100 CRITICAL.
   */
  scoreWeights: Record<
    "range_shift" | "new_station" | "village_proximity" | "prolonged_absence" | "unusual_movement",
    number
  >;
}

export const DEFAULT_ANOMALY_CONFIG: AnomalyConfig = {
  absenceDays: 14,
  absenceHighDays: 21,
  recentWindowDays: 7,
  minHistoricalObservations: 3,
  rangeBufferKm: 2.5,
  rangeShiftHighKm: 5,
  movementDeviationFactor: 2,
  movementMinGaps: 3,
  movementMinTypicalKm: 0.5,
  villageProximityMinCaptures: 1,
  bufferProximityMinCaptures: 1,
  centroidShiftThresholdKm: { core: 2.5, buffer: 5.0, village: 2.5 },
  stationActivationGraceDays: 14,
  scoreWeights: {
    new_station: 30,
    unusual_movement: 40,
    range_shift: 60,
    prolonged_absence: 60,
    village_proximity: 85,
  },
};

/**
 * Env overrides for every configurable threshold — deploy-time tuning
 * without code changes. Read once per engine construction; invalid
 * values are ignored and fall back to the defaults.
 */
export function readAnomalyConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): Partial<AnomalyConfig> {
  const num = (v: string | undefined): number | undefined => {
    if (v === undefined) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const weights = (): AnomalyConfig["scoreWeights"] | undefined => {
    const w: Partial<AnomalyConfig["scoreWeights"]> = {};
    for (const key of [
      "new_station",
      "unusual_movement",
      "range_shift",
      "prolonged_absence",
      "village_proximity",
    ] as const) {
      const v = num(env[`ANOMALY_WEIGHT_${key.toUpperCase()}`]);
      if (v !== undefined) w[key] = v;
    }
    return Object.keys(w).length > 0 ? (w as AnomalyConfig["scoreWeights"]) : undefined;
  };

  const pick = (key: string, target: (v: number) => Partial<AnomalyConfig>) => {
    const v = num(env[key]);
    return v !== undefined ? target(v) : {};
  };

  return {
    ...pick("ABSENCE_DAYS", (v) => ({ absenceDays: v })),
    ...pick("ABSENCE_HIGH_DAYS", (v) => ({ absenceHighDays: v })),
    ...pick("RECENT_WINDOW_DAYS", (v) => ({ recentWindowDays: v })),
    ...pick("MIN_HISTORICAL_OBSERVATIONS", (v) => ({ minHistoricalObservations: v })),
    ...pick("RANGE_BUFFER_KM", (v) => ({ rangeBufferKm: v })),
    ...pick("RANGE_SHIFT_HIGH_KM", (v) => ({ rangeShiftHighKm: v })),
    ...pick("MOVEMENT_DEVIATION_FACTOR", (v) => ({ movementDeviationFactor: v })),
    ...pick("MOVEMENT_MIN_GAPS", (v) => ({ movementMinGaps: v })),
    ...pick("MOVEMENT_MIN_TYPICAL_KM", (v) => ({ movementMinTypicalKm: v })),
    ...pick("VILLAGE_PROXIMITY_MIN_CAPTURES", (v) => ({ villageProximityMinCaptures: v })),
    ...pick("BUFFER_PROXIMITY_MIN_CAPTURES", (v) => ({ bufferProximityMinCaptures: v })),
    ...pick("STATION_ACTIVATION_GRACE_DAYS", (v) => ({ stationActivationGraceDays: v })),
    ...centroid(),
    ...(weights() !== undefined ? { scoreWeights: weights() } : {}),
  };

  // Per-zone centroid-shift thresholds: merge any set env override into
  // the full defaults (so setting only the buffer value keeps the others).
  function centroid(): Partial<AnomalyConfig> {
    const base = DEFAULT_ANOMALY_CONFIG.centroidShiftThresholdKm;
    const core = num(env.CENTROID_SHIFT_CORE_KM);
    const buffer = num(env.CENTROID_SHIFT_BUFFER_KM);
    const village = num(env.CENTROID_SHIFT_VILLAGE_KM);
    if (core === undefined && buffer === undefined && village === undefined) return {};
    return {
      centroidShiftThresholdKm: {
        core: core ?? base.core,
        buffer: buffer ?? base.buffer,
        village: village ?? base.village,
      },
    };
  }
}
