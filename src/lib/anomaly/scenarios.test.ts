import { describe, expect, it } from "vitest";
import { DEMO_SCENARIOS, runAllScenarios } from "./scenarios";
import { buildDataset } from "@/lib/data/mock/seed/dataset";
import type { Alert, Observation, Tiger } from "@/lib/types";
import { detectAnomalies } from "./engine";

/** Pinned to the seed dataset's timeline (mid-Aug 2026). */
const SCENARIO_NOW = new Date("2026-08-16T12:00:00Z");

const dataset = buildDataset();
const stations = dataset.stations;

const SEVERITY_RANK: Record<Alert["severity"] | "normal", number> = {
  normal: -1,
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

interface ScenarioResult {
  /** Fired alert types, in engine order (empty = NORMAL). */
  firedTypes: Alert["type"][];
  /** Highest anomaly score across produced alerts (0 = none). */
  score: number;
  /** Highest severity (or "normal" when nothing fired). */
  severity: Alert["severity"] | "normal";
  /** The alerts the engine actually produced. */
  alerts: Alert[];
}

function runEngine(
  tiger: Tiger,
  observations: Observation[],
): ScenarioResult {
  const alerts = detectAnomalies(
    {
      tigers: [tiger],
      stations,
      observations,
      existingAlerts: [],
    },
    SCENARIO_NOW,
  );
  const firedTypes = [...new Set(alerts.map((a) => a.type))];
  const score = alerts.reduce((m, a) => Math.max(m, a.score ?? 0), 0);
  // Headline severity = the strongest rule-based severity on a produced
  // alert (matches the alert cards); the score is a separate axis.
  const severity =
    alerts.reduce<Alert["severity"] | "normal">(
      (max, a) => (SEVERITY_RANK[a.severity] > SEVERITY_RANK[max] ? a.severity : max),
      "normal",
    );
  return { firedTypes, score, severity, alerts };
}

function observationsOf(tigerId: string): Observation[] {
  return dataset.observations
    .filter((o) => o.tigerId === tigerId)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

/**
 * The full survey (every tiger's observations) minus the given ids.
 * Station history is a network property — a station counts as established
 * from its FIRST observation across ALL tigers, so scenarios must feed the
 * whole log or every camera looks freshly installed. The engine derives
 * each tiger's own history from this same list, so scenario signals are
 * unchanged; only the survey-effort record is made complete.
 */
function surveyExcluding(excludeIds: string[]): Observation[] {
  const excluded = new Set(excludeIds);
  return dataset.observations.filter((o) => !excluded.has(o.id));
}

function tiger(id: string): Tiger {
  const t = dataset.tigers.find((x) => x.id === id);
  if (!t) throw new Error(`Scenario tiger ${id} missing from seed`);
  return t;
}

/** Build a pinned observation at a real seed station (coordinates inherited). */
function pin(
  id: string,
  tigerId: string,
  cameraId: string,
  timestamp: string,
): Observation {
  const station = stations.find((s) => s.id === cameraId);
  if (!station) throw new Error(`Scenario station ${cameraId} missing`);
  return {
    id,
    tigerId,
    cameraId,
    timestamp,
    latitude: station.latitude,
    longitude: station.longitude,
    confidence: 0.92,
    visualSimilarity: 0.85,
    species: "tiger",
    reviewed: true,
    reviewRequired: false,
  };
}

/**
 * 1 · NORMAL MOVEMENT — T-002 (Maya) inside her established home range.
 * No detector fires: score 0, NORMAL.
 */
function normalMovement(): ScenarioResult {
  return runEngine(tiger("T-002"), surveyExcluding([]));
}

/**
 * 2 · RANGE SHIFT — T-001 (Raj) pushes west of his core range, before
 * any settlement contact (village-adjacent capture excluded). The engine
 * fires range_shift plus a routine new-station co-signal.
 */
function rangeShift(): ScenarioResult {
  const mine = observationsOf("T-001").filter((o) => o.id !== "OBS-S04");
  const t = tiger("T-001");
  return runEngine({ ...t, lastSeen: mine[mine.length - 1].timestamp }, surveyExcluding(["OBS-S04"]));
}

/**
 * 3 · VILLAGE PROXIMITY — T-006 (Shanti) captured at village-adjacent
 * station CAM-27 (South Road). Single pure signal: village_proximity.
 */
function villageProximity(): ScenarioResult {
  return runEngine(tiger("T-006"), surveyExcluding([]));
}

/**
 * 4 · NEW CAMERA STATION — T-004 (Kali) captured for the first time at
 * CAM-14 (Central Junction), a station inside her established range, so
 * no other detector fires. Single pure signal: new_station.
 */
function newStation(): ScenarioResult {
  const mine = [
    ...observationsOf("T-004"),
    pin("SCN-4A", "T-004", "CAM-10", "2026-08-14T04:00:00Z"),
    pin("SCN-4B", "T-004", "CAM-14", "2026-08-15T04:00:00Z"),
  ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const t = tiger("T-004");
  return runEngine(
    { ...t, lastSeen: mine[mine.length - 1].timestamp },
    [
      ...surveyExcluding([]),
      pin("SCN-4A", "T-004", "CAM-10", "2026-08-14T04:00:00Z"),
      pin("SCN-4B", "T-004", "CAM-14", "2026-08-15T04:00:00Z"),
    ],
  );
}

/**
 * 5 · PROLONGED ABSENCE — T-003 (Bheem) has not been detected for 16
 * days (last capture 31 Jul, well inside his typical ~2–4 day interval).
 * The engine explicitly avoids interpreting absence as death/poaching.
 */
function prolongedAbsence(): ScenarioResult {
  const mine = observationsOf("T-003").filter(
    (o) => o.timestamp <= "2026-07-31T23:59:59Z",
  );
  const t = tiger("T-003");
  return runEngine(
    { ...t, lastSeen: "2026-07-31T23:00:00Z" },
    surveyExcluding(
      observationsOf("T-003")
        .filter((o) => o.timestamp > "2026-07-31T23:59:59Z")
        .map((o) => o.id),
    ),
  );
}

/**
 * 6 · COMBINED HIGH PRIORITY — T-001's full seeded story: range shift
 * AND village proximity AND a new station. Multiple weak/strong signals
 * combine into a single critical-priority view (score 100).
 */
function combinedHigh(): ScenarioResult {
  return runEngine(tiger("T-001"), surveyExcluding([]));
}

describe("demo scenarios (Module 5)", () => {
  it("has six deterministic scenarios", () => {
    expect(DEMO_SCENARIOS).toHaveLength(6);
    const ids = DEMO_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("is fully deterministic across runs", () => {
    const first = runAllScenarios();
    const second = runAllScenarios();
    expect(first.map((r) => r.firedTypes)).toEqual(
      second.map((r) => r.firedTypes),
    );
    expect(first.map((r) => r.score)).toEqual(second.map((r) => r.score));
    expect(first.map((r) => r.alerts.length)).toEqual(
      second.map((r) => r.alerts.length),
    );
  });

  it("scenario 1: normal movement fires nothing", () => {
    const result = runAllScenarios()[0];
    expect(result.firedTypes).toEqual([]);
    expect(result.score).toBe(0);
    expect(result.severity).toBe("normal");
    expect(result.alerts).toHaveLength(0);
  });

  it("scenario 2: range shift (with a routine new-station co-signal)", () => {
    const result = runAllScenarios()[1];
    expect(result.firedTypes).toContain("range_shift");
    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(result.severity).toBe("high");
    // Explainable: the range-shift alert explains WHY and cites evidence.
    const shift = result.alerts.find((a) => a.type === "range_shift");
    expect(shift?.explanation).toMatch(/from its established activity area/i);
    expect(shift?.evidence?.length).toBeGreaterThan(0);
    expect(shift?.stationId).toBeDefined();
  });

  it("scenario 3: village proximity fires critically on a RECENT village capture", () => {
    const result = runAllScenarios()[2];
    // The village signal must fire — a core tiger reaching the fringe is
    // unusual by definition, so honest co-signals may join it.
    expect(result.firedTypes).toContain("village_proximity");
    expect(result.severity).toBe("critical");
    const alert = result.alerts.find((a) => a.type === "village_proximity");
    expect(alert?.explanation).toMatch(/settlement boundary/i);
    expect(alert?.explanation).not.toMatch(/attack|conflict is imminent/i);
    // The trigger is the recent capture count, not a stale historical visit.
    expect(alert?.trigger?.label).toBe("Village-adjacent captures");
  });

  it("scenario 4: new camera station fires as a pure single signal", () => {
    const result = runAllScenarios()[3];
    expect(result.firedTypes).toEqual(["new_station"]);
    expect(result.severity).toBe("low");
  });

  it("scenario 5: prolonged absence fires with verification wording", () => {
    const result = runAllScenarios()[4];
    expect(result.firedTypes).toEqual(["prolonged_absence"]);
    expect(result.severity).toBe("medium");
    const alert = result.alerts[0];
    expect(alert.explanation).toMatch(/does not necessarily indicate physical absence/i);
  });

  it("scenario 6: combined signals produce a critical priority view", () => {
    const result = runAllScenarios()[5];
    expect(result.firedTypes).toContain("range_shift");
    expect(result.firedTypes).toContain("village_proximity");
    expect(result.score).toBe(100);
    expect(result.severity).toBe("critical");
  });
});
