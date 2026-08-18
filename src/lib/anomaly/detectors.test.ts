import { describe, expect, it } from "vitest";
import type {
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
import { DEFAULT_ANOMALY_CONFIG, readAnomalyConfigFromEnv } from "./config";
import { detectAnomalies, type AnomalyInput } from "./engine";

const NOW = new Date("2026-08-16T12:00:00Z");

function station(id: string, lat: number, lng: number, nearVillage = false): CameraStation {
  return {
    id,
    name: `Station ${id}`,
    zone: nearVillage ? "Village-adjacent" : "Core",
    latitude: lat,
    longitude: lng,
    status: "active",
    habitat: "Mixed",
    nearVillage,
  };
}

function obs(
  id: string,
  tigerId: string,
  cameraId: string,
  timestamp: string,
  lat: number,
  lng: number,
): Observation {
  return {
    id,
    tigerId,
    cameraId,
    timestamp,
    latitude: lat,
    longitude: lng,
    confidence: 0.95,
    visualSimilarity: 0.9,
    species: "tiger",
    reviewed: true,
    reviewRequired: false,
  };
}

function tiger(id: string, lastSeen: string, status: Tiger["status"] = "active"): Tiger {
  return {
    id,
    name: id,
    sex: "unknown",
    status,
    firstSeen: "2025-01-01T00:00:00Z",
    lastSeen,
    confidence: 0.9,
  };
}

const CORE = [
  [21.71, 79.29],
  [21.72, 79.3],
  [21.715, 79.295],
] as const;

/**
 * Pre-window activity at every station the fixtures use, from a phantom
 * tiger — so the stations count as ESTABLISHED on the survey grid. A
 * station with no recorded history is treated as a newly installed
 * camera, which is survey coverage, not behavioral change.
 */
const SURVEY_GRID: Observation[] = [
  obs("sv-c1", "T-SURVEY", "CAM-1", "2026-05-01T00:00:00Z", 21.71, 79.29),
  obs("sv-v", "T-SURVEY", "CAM-V", "2026-05-01T00:00:00Z", 21.66, 79.25),
  obs("sv-f", "T-SURVEY", "CAM-F", "2026-05-01T00:00:00Z", 21.71, 79.15),
];

function input(overrides: Partial<AnomalyInput> = {}): AnomalyInput {
  return {
    tigers: [],
    stations: [station("CAM-1", 21.71, 79.29), station("CAM-V", 21.66, 79.25, true)],
    existingAlerts: [],
    ...overrides,
    observations: [...SURVEY_GRID, ...(overrides.observations ?? [])],
  };
}

/** Run detection with an optional config override (thresholds are configurable). */
function detect(
  i: AnomalyInput,
  config?: Partial<typeof DEFAULT_ANOMALY_CONFIG>,
): ReturnType<typeof detectAnomalies> {
  return detectAnomalies(i, NOW, config ? { config } : {});
}

/** 3 historical core captures + 1 recent capture at the given station. */
function homePlusRecent(
  tigerId: string,
  recentCamera: string,
  recentLat: number,
  recentLng: number,
  recentDate = "2026-08-15T03:00:00Z",
): Observation[] {
  return [
    obs("h1", tigerId, "CAM-1", "2026-06-15T03:00:00Z", CORE[0][0], CORE[0][1]),
    obs("h2", tigerId, "CAM-1", "2026-06-20T03:00:00Z", CORE[1][0], CORE[1][1]),
    obs("h3", tigerId, "CAM-1", "2026-07-01T03:00:00Z", CORE[2][0], CORE[2][1]),
    obs("r1", tigerId, recentCamera, recentDate, recentLat, recentLng),
  ];
}

describe("range_shift detector", () => {
  it("fires with the observed displacement, prototype threshold and difference", () => {
    const t = tiger("T-RS", "2026-08-15T00:00:00Z");
    const alerts = detect(input({
      tigers: [t],
      observations: homePlusRecent("T-RS", "CAM-V", 21.65, 79.23),
    }));
    const shift = alerts.find((a) => a.type === "range_shift");
    expect(shift).toBeDefined();
    expect(shift!.trigger).toEqual({
      observed: expect.any(Number),
      threshold: DEFAULT_ANOMALY_CONFIG.centroidShiftThresholdKm.core,
      unit: "km",
      label: "Range centroid displacement",
    });
    // ~9 km centroid shift vs the 2.5 km core threshold.
    expect(shift!.trigger!.observed).toBeGreaterThan(5);
    const diff = shift!.trigger!.observed - shift!.trigger!.threshold;
    expect(diff).toBeGreaterThan(0);
    // Thresholds are configurable — raising both silences the alert.
    const lax = detect(
      input({
        tigers: [t],
        observations: homePlusRecent("T-RS", "CAM-V", 21.65, 79.23),
      }),
      { rangeBufferKm: 20, centroidShiftThresholdKm: { core: 20, buffer: 20, village: 20 } },
    );
    expect(lax.find((a) => a.type === "range_shift")).toBeUndefined();
  });

  it("stays quiet when recent sightings are inside the home range", () => {
    const t = tiger("T-RS2", "2026-08-15T00:00:00Z");
    const alerts = detect(input({
      tigers: [t],
      observations: homePlusRecent("T-RS2", "CAM-1", CORE[2][0], CORE[2][1]),
    }));
    expect(alerts.find((a) => a.type === "range_shift")).toBeUndefined();
  });
});

describe("new_station detector", () => {
  it("fires only on the FIRST visit to a station (flag-based, no numeric trigger)", () => {
    const t = tiger("T-NS", "2026-08-15T00:00:00Z");
    const first = detectAnomalies(
      input({
        tigers: [t],
        observations: homePlusRecent("T-NS", "CAM-V", 21.65, 79.23),
      }),
      NOW,
    );
    const ns = first.find((a) => a.type === "new_station");
    expect(ns).toBeDefined();
    expect(ns!.stationId).toBe("CAM-V");
    // Flag-based: no numeric comparison exists, so no trigger object.
    expect(ns!.trigger).toBeUndefined();

    // A station first used BEFORE the recent window, then used again
    // recently, is not "new" (its first visit predates the window).
    const again = detect(input({
      tigers: [t],
      observations: [
        obs("h1", "T-NS", "CAM-1", "2026-06-15T03:00:00Z", CORE[0][0], CORE[0][1]),
        obs("h2", "T-NS", "CAM-1", "2026-06-20T03:00:00Z", CORE[1][0], CORE[1][1]),
        obs("oldv", "T-NS", "CAM-V", "2026-07-01T03:00:00Z", 21.65, 79.23),
        obs("r2", "T-NS", "CAM-V", "2026-08-15T03:00:00Z", 21.65, 79.23),
      ],
    }));
    expect(again.find((a) => a.type === "new_station")).toBeUndefined();
  });
});

describe("village_proximity detector", () => {
  it("fires with the village-adjacent capture count as the trigger", () => {
    const t = tiger("T-VP", "2026-08-15T00:00:00Z");
    const alerts = detect(input({
      tigers: [t],
      observations: [
        ...homePlusRecent("T-VP", "CAM-1", CORE[2][0], CORE[2][1]),
        obs("v1", "T-VP", "CAM-V", "2026-08-15T03:00:00Z", 21.66, 79.25),
        obs("v2", "T-VP", "CAM-V", "2026-08-16T03:00:00Z", 21.66, 79.25),
      ],
    }));
    const vp = alerts.find((a) => a.type === "village_proximity");
    expect(vp).toBeDefined();
    expect(vp!.severity).toBe("critical");
    expect(vp!.trigger).toEqual({
      observed: 2,
      threshold: DEFAULT_ANOMALY_CONFIG.villageProximityMinCaptures,
      unit: "captures",
      label: "Village-adjacent captures",
    });
    // The count threshold is configurable — raising it silences one capture.
    const strict = detect(
      input({
        tigers: [t],
        observations: [
          ...homePlusRecent("T-VP", "CAM-1", CORE[2][0], CORE[2][1]),
          obs("v1", "T-VP", "CAM-V", "2026-08-15T03:00:00Z", 21.66, 79.25),
        ],
      }),
      { villageProximityMinCaptures: 2 },
    );
    expect(strict.find((a) => a.type === "village_proximity")).toBeUndefined();
  });

  it("does NOT fire on a STALE village visit — only recent captures count", () => {
    // This tiger's only village-adjacent capture was two months ago.
    // History alone is not an alert.
    const t = tiger("T-VP2", "2026-07-15T00:00:00Z");
    const alerts = detect(input({
      tigers: [t],
      observations: [
        obs("h1", "T-VP2", "CAM-1", "2026-06-15T03:00:00Z", CORE[0][0], CORE[0][1]),
        obs("oldv", "T-VP2", "CAM-V", "2026-06-10T03:00:00Z", 21.66, 79.25),
        obs("r1", "T-VP2", "CAM-1", "2026-08-15T03:00:00Z", CORE[2][0], CORE[2][1]),
      ],
    }));
    expect(alerts.find((a) => a.type === "village_proximity")).toBeUndefined();
  });

  it("notes the historical baseline when a village station was routinely used", () => {
    const t = tiger("T-VP3", "2026-08-15T00:00:00Z");
    const alerts = detect(input({
      tigers: [t],
      observations: [
        // Established village-fringe history (pre-window), plus a recent one.
        obs("h1", "T-VP3", "CAM-V", "2026-06-15T03:00:00Z", 21.66, 79.25),
        obs("h2", "T-VP3", "CAM-V", "2026-07-01T03:00:00Z", 21.66, 79.25),
        obs("r1", "T-VP3", "CAM-V", "2026-08-15T03:00:00Z", 21.66, 79.25),
      ],
    }));
    const vp = alerts.find((a) => a.type === "village_proximity");
    expect(vp).toBeDefined();
    // Fires (recent capture) but the evidence names the historical
    // baseline — monitoring, not necessarily new movement.
    expect(vp!.evidence?.some((e) => /Historical baseline/.test(e))).toBe(true);
  });
});

describe("prolonged_absence detector", () => {
  it("fires with elapsed days vs the configurable absence threshold", () => {
    // A previously REGULAR individual: established history at ~7-day
    // intervals, then 32 days of silence. The camera NETWORK kept
    // recording after its last capture (T-SURVEY at 14 Aug) — so the
    // absence is not a survey artefact.
    const t = tiger("T-PA", "2026-07-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [
          obs("o1", "T-PA", "CAM-1", "2026-06-25T03:00:00Z", 21.71, 79.29),
          obs("o2", "T-PA", "CAM-1", "2026-07-01T03:00:00Z", 21.72, 79.3),
          obs("o3", "T-PA", "CAM-1", "2026-07-08T03:00:00Z", 21.715, 79.295),
          obs("o4", "T-PA", "CAM-1", "2026-07-15T03:00:00Z", 21.71, 79.29),
          // The network stayed alive after the tiger went quiet.
          obs("sv-late", "T-SURVEY", "CAM-1", "2026-08-14T03:00:00Z", 21.71, 79.29),
        ],
      }),
      NOW,
    );
    const pa = alerts.find((a) => a.type === "prolonged_absence");
    expect(pa).toBeDefined();
    expect(pa!.trigger).toEqual({
      observed: expect.any(Number),
      threshold: DEFAULT_ANOMALY_CONFIG.absenceDays,
      unit: "days",
      label: "Days since last capture",
    });
    // ~32.5 days elapsed vs the 14-day threshold.
    expect(pa!.trigger!.observed).toBeGreaterThan(32);
    expect(pa!.trigger!.observed).toBeLessThan(33);
    expect(pa!.trigger!.observed - pa!.trigger!.threshold).toBeGreaterThan(0);
    // The evidence confirms the survey stayed active — the absence is
    // genuine, not a coverage artefact.
    expect(pa!.evidence?.some((e) => /Survey coverage/.test(e))).toBe(true);

    // A longer configurable threshold silences the alert.
    const lax = detect(
      input({
        tigers: [t],
        observations: [obs("o1", "T-PA", "CAM-1", "2026-07-15T00:00:00Z", 21.71, 79.29)],
      }),
      { absenceDays: 40 },
    );
    expect(lax.find((a) => a.type === "prolonged_absence")).toBeUndefined();
  });

  it("never flags inactive tigers", () => {
    const t = tiger("T-PA2", "2026-07-01T00:00:00Z", "inactive");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [obs("o1", "T-PA2", "CAM-1", "2026-07-01T00:00:00Z", 21.71, 79.29)],
      }),
      NOW,
    );
    expect(alerts.find((a) => a.type === "prolonged_absence")).toBeUndefined();
  });

  it("suppresses absence when the WHOLE network went quiet — insufficient data, not tiger absent", () => {
    // T-PA3 went quiet on 15 Jul, and NOTHING was recorded anywhere
    // after that (no post-absence survey activity) — the cameras were
    // down, so the "absence" cannot be judged.
    const t = tiger("T-PA3", "2026-07-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [
          obs("o1", "T-PA3", "CAM-1", "2026-06-25T03:00:00Z", 21.71, 79.29),
          obs("o2", "T-PA3", "CAM-1", "2026-07-01T03:00:00Z", 21.72, 79.3),
          obs("o3", "T-PA3", "CAM-1", "2026-07-08T03:00:00Z", 21.715, 79.295),
          obs("o4", "T-PA3", "CAM-1", "2026-07-15T03:00:00Z", 21.71, 79.29),
          // Survey grid is all from May — no network activity after 15 Jul.
        ],
      }),
      NOW,
    );
    expect(alerts.find((a) => a.type === "prolonged_absence")).toBeUndefined();
  });
});

describe("unusual_movement detector", () => {
  it("fires with the observed step vs the effective threshold (typical × factor)", () => {
    const t = tiger("T-UM", "2026-08-15T00:00:00Z");
    const alerts = detect(input({
      tigers: [t],
      stations: [station("CAM-1", 21.71, 79.29), station("CAM-F", 21.71, 79.15)],
      observations: [
        // 4 routine ~1 km captures, then a ~13 km westward step.
        obs("s1", "T-UM", "CAM-1", "2026-08-01T03:00:00Z", CORE[0][0], CORE[0][1]),
        obs("s2", "T-UM", "CAM-1", "2026-08-03T03:00:00Z", CORE[1][0], CORE[1][1]),
        obs("s3", "T-UM", "CAM-1", "2026-08-05T03:00:00Z", CORE[2][0], CORE[2][1]),
        obs("s4", "T-UM", "CAM-1", "2026-08-07T03:00:00Z", CORE[1][0], CORE[1][1]),
        obs("far", "T-UM", "CAM-F", "2026-08-15T03:00:00Z", 21.71, 79.15),
      ],
    }));
    const um = alerts.find((a) => a.type === "unusual_movement");
    expect(um).toBeDefined();
    expect(um!.trigger).toEqual({
      observed: expect.any(Number),
      threshold: expect.any(Number),
      unit: "km",
      label: "Recent displacement",
    });
    expect(um!.trigger!.observed).toBeGreaterThan(10); // ~13 km step
    expect(um!.trigger!.threshold).toBeLessThan(5); // typical ~1 km × 2
    expect(um!.trigger!.observed).toBeGreaterThan(um!.trigger!.threshold);

    // A larger deviation factor silences the same history — the ~15.5 km
    // step is ~20× the ~0.76 km typical step, so a factor of 40 keeps it
    // quiet while 2 (the default) fires it.
    const lax = detect(
      input({
        tigers: [t],
        stations: [station("CAM-1", 21.71, 79.29), station("CAM-F", 21.71, 79.15)],
        observations: [
          obs("s1", "T-UM", "CAM-1", "2026-08-01T03:00:00Z", CORE[0][0], CORE[0][1]),
          obs("s2", "T-UM", "CAM-1", "2026-08-03T03:00:00Z", CORE[1][0], CORE[1][1]),
          obs("s3", "T-UM", "CAM-1", "2026-08-05T03:00:00Z", CORE[2][0], CORE[2][1]),
          obs("s4", "T-UM", "CAM-1", "2026-08-07T03:00:00Z", CORE[1][0], CORE[1][1]),
          obs("far", "T-UM", "CAM-F", "2026-08-15T03:00:00Z", 21.71, 79.15),
        ],
      }),
      { movementDeviationFactor: 40 },
    );
    expect(lax.find((a) => a.type === "unusual_movement")).toBeUndefined();
  });
});

describe("combined anomalies", () => {
  it("range shift + village proximity combine into a critical, higher-scored alert", () => {
    const t = tiger("T-COMB", "2026-08-15T00:00:00Z");
    const alerts = detect(input({
      tigers: [t],
      observations: homePlusRecent("T-COMB", "CAM-V", 21.65, 79.23),
    }));
    const shift = alerts.find((a) => a.type === "range_shift");
    const village = alerts.find((a) => a.type === "village_proximity");
    expect(shift).toBeDefined();
    expect(village).toBeDefined();

    // Each alert keeps ITS OWN trigger (never collapsed to one value).
    expect(shift!.trigger!.label).toBe("Range centroid displacement");
    expect(village!.trigger!.label).toBe("Village-adjacent captures");

    // The combined score reflects both weights (60 + 85 = 145 → capped 100).
    expect(shift!.score).toBe(100);
    expect(village!.score).toBe(100);
    // Combined severity escalates past the strongest single signal.
    expect(shift!.severity).toBe("critical");
    // Combined evidence cites the co-occurring signal.
    expect(shift!.evidence?.some((e) => /Co-occurring signal/.test(e))).toBe(true);
  });

  it("three co-firing signals escalate severity one step", () => {
    const t = tiger("T-TRI", "2026-08-15T00:00:00Z");
    const alerts = detect(input({
      tigers: [t],
      stations: [station("CAM-1", 21.71, 79.29), station("CAM-F", 21.71, 79.15), station("CAM-V", 21.66, 79.25, true)],
      observations: [
        obs("s1", "T-TRI", "CAM-1", "2026-08-01T03:00:00Z", CORE[0][0], CORE[0][1]),
        obs("s2", "T-TRI", "CAM-1", "2026-08-03T03:00:00Z", CORE[1][0], CORE[1][1]),
        obs("s3", "T-TRI", "CAM-1", "2026-08-05T03:00:00Z", CORE[2][0], CORE[2][1]),
        obs("s4", "T-TRI", "CAM-1", "2026-08-07T03:00:00Z", CORE[1][0], CORE[1][1]),
        // A far, village-adjacent, never-before-used station.
        obs("far", "T-TRI", "CAM-V", "2026-08-15T03:00:00Z", 21.65, 79.23),
      ],
    }));
    const shift = alerts.find((a) => a.type === "range_shift");
    expect(shift).toBeDefined();
    expect(shift!.score).toBe(100);
    expect(shift!.severity).toBe("critical");
    const coSignals = (shift!.evidence ?? []).filter((e) => /Co-occurring signal/.test(e));
    expect(coSignals.length).toBeGreaterThanOrEqual(2);
  });
});

describe("readAnomalyConfigFromEnv — thresholds are deploy-time configurable", () => {
  it("parses every documented threshold and ignores invalid values", () => {
    const cfg = readAnomalyConfigFromEnv({
      ABSENCE_DAYS: "20",
      RANGE_BUFFER_KM: "4.5",
      MOVEMENT_DEVIATION_FACTOR: "3",
      VILLAGE_PROXIMITY_MIN_CAPTURES: "2",
      ANOMALY_WEIGHT_VILLAGE_PROXIMITY: "90",
      ABSENCE_HIGH_DAYS: "not-a-number",
    });
    expect(cfg.absenceDays).toBe(20);
    expect(cfg.rangeBufferKm).toBe(4.5);
    expect(cfg.movementDeviationFactor).toBe(3);
    expect(cfg.villageProximityMinCaptures).toBe(2);
    expect(cfg.scoreWeights?.village_proximity).toBe(90);
    expect(cfg.absenceHighDays).toBeUndefined(); // invalid → default
  });

  it("returns an empty override set when nothing is set", () => {
    expect(readAnomalyConfigFromEnv({})).toEqual({});
  });
});
