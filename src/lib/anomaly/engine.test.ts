import { describe, expect, it } from "vitest";
import type {
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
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

describe("detectAnomalies", () => {
  it("flags a prolonged absence with verification wording", () => {
    // A previously REGULAR individual: established ~weekly history, then
    // 32 days of silence (the regularity gate needs a real cadence). The
    // network kept recording (sv-late) so the absence is not a survey artefact.
    const t = tiger("T-001", "2026-07-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [
          obs("o1", "T-001", "CAM-1", "2026-06-25T03:00:00Z", 21.71, 79.29),
          obs("o2", "T-001", "CAM-1", "2026-07-01T03:00:00Z", 21.72, 79.3),
          obs("o3", "T-001", "CAM-1", "2026-07-08T03:00:00Z", 21.715, 79.295),
          obs("o4", "T-001", "CAM-1", "2026-07-15T03:00:00Z", 21.71, 79.29),
          // The camera network stayed active after the tiger went quiet.
          obs("sv-late", "T-SURVEY", "CAM-1", "2026-08-14T03:00:00Z", 21.71, 79.29),
        ],
      }),
      NOW,
    );
    const absence = alerts.find((a) => a.type === "prolonged_absence");
    expect(absence).toBeDefined();
    expect(absence!.severity).toBe("high"); // 32 days ≥ 21
    expect(absence!.description).toMatch(/requires verification/i);
    expect(absence!.description).toMatch(/32 days/);
  });

  it("does not flag absence for inactive tigers", () => {
    const t = tiger("T-002", "2026-07-01T00:00:00Z", "inactive");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [obs("o1", "T-002", "CAM-1", "2026-07-01T00:00:00Z", 21.71, 79.29)],
      }),
      NOW,
    );
    expect(alerts.some((a) => a.type === "prolonged_absence")).toBe(false);
  });

  it("raises a critical village-proximity alert for near-village stations", () => {
    const t = tiger("T-003", "2026-08-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [obs("o1", "T-003", "CAM-V", "2026-08-15T02:00:00Z", 21.66, 79.25)],
      }),
      NOW,
    );
    const village = alerts.find((a) => a.type === "village_proximity");
    expect(village).toBeDefined();
    expect(village!.severity).toBe("critical");
    expect(village!.stationId).toBe("CAM-V");
  });

  it("only flags recently-first-used stations as new_station", () => {
    const recent = tiger("T-004", "2026-08-12T00:00:00Z");
    const recentAlerts = detectAnomalies(
      input({
        tigers: [recent],
        observations: [obs("o1", "T-004", "CAM-1", "2026-08-12T03:00:00Z", 21.71, 79.29)],
      }),
      NOW,
    );
    expect(recentAlerts.some((a) => a.type === "new_station")).toBe(true);

    // A tiger whose only history is months old shouldn't flood the feed.
    const old = tiger("T-005", "2026-06-01T00:00:00Z");
    const oldAlerts = detectAnomalies(
      input({
        tigers: [old],
        observations: [obs("o1", "T-005", "CAM-1", "2026-06-01T03:00:00Z", 21.71, 79.29)],
      }),
      NOW,
    );
    expect(oldAlerts.some((a) => a.type === "new_station")).toBe(false);
  });

  it("detects a range shift when recent sightings leave the home range", () => {
    const t = tiger("T-006", "2026-08-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [
          obs("h1", "T-006", "CAM-1", "2026-06-15T03:00:00Z", CORE[0][0], CORE[0][1]),
          obs("h2", "T-006", "CAM-1", "2026-06-20T03:00:00Z", CORE[1][0], CORE[1][1]),
          obs("h3", "T-006", "CAM-1", "2026-07-01T03:00:00Z", CORE[2][0], CORE[2][1]),
          obs("r1", "T-006", "CAM-V", "2026-08-15T03:00:00Z", 21.65, 79.23),
        ],
      }),
      NOW,
    );
    const shift = alerts.find((a) => a.type === "range_shift");
    expect(shift).toBeDefined();
    // ~9km outside ≥ 5 alone would be high, but CAM-V is village-adjacent
    // so village proximity co-fires → combined severity escalates to
    // critical (Module 5: multiple signals combine into a stronger alert).
    expect(shift!.severity).toBe("critical");
    expect(shift!.description).toMatch(/outside its established area/i);
    expect(shift!.score).toBeGreaterThanOrEqual(70);
    expect(shift!.explanation).toMatch(/combined weight/i);
    expect(shift!.evidence?.some((e) => /Co-occurring signal/.test(e))).toBe(true);
  });

  it("does not raise a range shift when recent sightings stay home", () => {
    const t = tiger("T-007", "2026-08-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [
          obs("h1", "T-007", "CAM-1", "2026-06-15T03:00:00Z", CORE[0][0], CORE[0][1]),
          obs("h2", "T-007", "CAM-1", "2026-06-20T03:00:00Z", CORE[1][0], CORE[1][1]),
          obs("h3", "T-007", "CAM-1", "2026-07-01T03:00:00Z", CORE[2][0], CORE[2][1]),
          obs("r1", "T-007", "CAM-1", "2026-08-15T03:00:00Z", CORE[2][0], CORE[2][1]),
        ],
      }),
      NOW,
    );
    expect(alerts.some((a) => a.type === "range_shift")).toBe(false);
  });

  it("dedups one-shot facts even after they are resolved", () => {
    // new_station / village_proximity are historical facts: once an alert
    // exists in any status, the same fact is never re-raised.
    const t = tiger("T-008", "2026-08-15T00:00:00Z");
    const makeObs = () => [
      obs("o1", "T-008", "CAM-1", "2026-08-15T03:00:00Z", 21.71, 79.29),
    ];
    const base = { tigers: [t], observations: makeObs() };

    const first = detectAnomalies(input(base), NOW);
    expect(first.length).toBe(1); // new_station

    const second = detectAnomalies(
      input({ ...base, existingAlerts: first }),
      NOW,
    );
    expect(second.length).toBe(0);

    const resolved = first.map((a) => ({ ...a, status: "resolved" as const }));
    const third = detectAnomalies(
      input({ ...base, existingAlerts: resolved }),
      NOW,
    );
    expect(third.length).toBe(0); // still a historical fact
  });

  it("re-raises a persistent condition after it is resolved", () => {
    // Regular cadence (~10-day gaps) so the absence is a real deviation.
    // The network kept recording (sv-late) — coverage is sufficient.
    const t = tiger("T-010", "2026-07-10T00:00:00Z");
    const makeInput = () => ({
      tigers: [t],
      observations: [
        obs("o1", "T-010", "CAM-1", "2026-06-20T03:00:00Z", 21.71, 79.29),
        obs("o2", "T-010", "CAM-1", "2026-06-30T03:00:00Z", 21.72, 79.3),
        obs("o3", "T-010", "CAM-1", "2026-07-10T03:00:00Z", 21.715, 79.295),
        obs("sv-late", "T-SURVEY", "CAM-1", "2026-08-14T03:00:00Z", 21.71, 79.29),
      ],
    });

    const first = detectAnomalies(input(makeInput()), NOW);
    expect(first.some((a) => a.type === "prolonged_absence")).toBe(true);

    // Open alert blocks a duplicate while it stays open…
    const second = detectAnomalies(
      input({ ...makeInput(), existingAlerts: first }),
      NOW,
    );
    expect(second.length).toBe(0);

    // …but resolving it releases the key — the tiger is still absent.
    const resolved = first.map((a) => ({ ...a, status: "resolved" as const }));
    const third = detectAnomalies(
      input({ ...makeInput(), existingAlerts: resolved }),
      NOW,
    );
    expect(third.some((a) => a.type === "prolonged_absence")).toBe(true);
  });

  it("does not collide ids across runs within the same second", () => {
    // Two detections moments apart (same second, different ms) must not
    // mint the same id — this previously broke React list keys.
    const t = tiger("T-011", "2026-08-15T00:00:00Z");
    const makeInput = () => ({
      tigers: [t],
      observations: [obs("o1", "T-011", "CAM-V", "2026-08-15T03:00:00Z", 21.66, 79.25)],
    });
    const a = detectAnomalies(input(makeInput()), NOW);
    const b = detectAnomalies(
      input(makeInput()),
      new Date(NOW.getTime() + 250),
    );
    const ids = [...a.map((x) => x.id), ...b.map((x) => x.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toMatch(/^ALR-/);
  });

  it("flags an unusually large movement step relative to typical steps", () => {
    const t = tiger("T-012", "2026-08-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        stations: [
          station("CAM-1", 21.71, 79.29),
          station("CAM-F", 21.71, 79.15),
        ],
        observations: [
          // 4 routine captures ~1-1.5 km apart inside the core.
          obs("s1", "T-012", "CAM-1", "2026-08-01T03:00:00Z", CORE[0][0], CORE[0][1]),
          obs("s2", "T-012", "CAM-1", "2026-08-03T03:00:00Z", CORE[1][0], CORE[1][1]),
          obs("s3", "T-012", "CAM-1", "2026-08-05T03:00:00Z", CORE[2][0], CORE[2][1]),
          obs("s4", "T-012", "CAM-1", "2026-08-07T03:00:00Z", CORE[1][0], CORE[1][1]),
          // …then a ~13 km westward step.
          obs("far", "T-012", "CAM-F", "2026-08-15T03:00:00Z", 21.71, 79.15),
        ],
      }),
      NOW,
    );
    const movement = alerts.find((a) => a.type === "unusual_movement");
    expect(movement).toBeDefined();
    expect(movement!.evidence?.some((e) => /Deviation: \+\d+%/.test(e))).toBe(true);
    expect(movement!.explanation).toMatch(/typical consecutive displacement/i);
    // The far step also co-fires range_shift + new_station — combined view.
    expect(alerts.some((a) => a.type === "range_shift")).toBe(true);
  });

  it("does not flag small routine movement steps", () => {
    const t = tiger("T-013", "2026-08-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [
          obs("s1", "T-013", "CAM-1", "2026-08-01T03:00:00Z", CORE[0][0], CORE[0][1]),
          obs("s2", "T-013", "CAM-1", "2026-08-03T03:00:00Z", CORE[1][0], CORE[1][1]),
          obs("s3", "T-013", "CAM-1", "2026-08-05T03:00:00Z", CORE[2][0], CORE[2][1]),
          obs("s4", "T-013", "CAM-1", "2026-08-07T03:00:00Z", CORE[0][0], CORE[0][1]),
        ],
      }),
      NOW,
    );
    expect(alerts.some((a) => a.type === "unusual_movement")).toBe(false);
  });

  it("assigns stable alert ids and locations", () => {
    const t = tiger("T-009", "2026-08-15T00:00:00Z");
    const alerts = detectAnomalies(
      input({
        tigers: [t],
        observations: [obs("o1", "T-009", "CAM-V", "2026-08-15T03:00:00Z", 21.66, 79.25)],
      }),
      NOW,
    );
    const village = alerts.find((a) => a.type === "village_proximity")!;
    expect(village.id).toMatch(/^ALR-/);
    expect(village.location).toEqual({ latitude: 21.66, longitude: 79.25 });
    expect(village.relatedObservationId).toBe("o1");
  });
});
