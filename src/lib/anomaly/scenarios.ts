/**
 * Deterministic demo scenarios for the anomaly engine (Module 5).
 *
 * Each scenario replays a SLICE of the existing seeded Pench dataset
 * through the real `detectAnomalies` engine, so the demo shows exactly
 * what the engine detects — no hand-written alert text. The seed is
 * deterministic, so every run of a scenario produces identical output.
 *
 * SIMULATED DEMONSTRATION DATA — the observation histories below are
 * constructed from the project's fictional seed dataset; they do not
 * represent real Pench field data.
 */
import { buildDataset } from "@/lib/data/mock/seed/dataset";
import type { Alert, Observation, Tiger } from "@/lib/types";
import { detectAnomalies } from "./engine";

/** Pinned to the seed dataset's timeline (mid-Aug 2026). */
export const SCENARIO_NOW = new Date("2026-08-16T12:00:00Z");

const dataset = buildDataset();
const stations = dataset.stations;

const SEVERITY_RANK: Record<Alert["severity"] | "normal", number> = {
  normal: -1,
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

export interface ScenarioResult {
  /** Fired alert types, in engine order (empty = NORMAL). */
  firedTypes: Alert["type"][];
  /** Highest anomaly score across produced alerts (0 = none). */
  score: number;
  /** Highest severity (or "normal" when nothing fired). */
  severity: Alert["severity"] | "normal";
  /** The alerts the engine actually produced. */
  alerts: Alert[];
}

export interface DemoScenario {
  id: string;
  title: string;
  description: string;
  emoji: string;
  /**
   * The signal this scenario is designed to demonstrate. The card also
   * shows every detector that actually fired (co-signals are honest
   * engine output, not hidden).
   */
  primaryType: Alert["type"] | null;
  run: () => ScenarioResult;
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
 * station CAM-27 (South Road) — a RECENT capture. The detector fires on
 * movement NOW, never on a stale historical visit. (A core-range tiger
 * reaching the village fringe is unusual by definition, so honest
 * co-signals — range shift / unusual movement — may fire alongside.)
 */
function villageProximity(): ScenarioResult {
  const recent = pin("SCN-3A", "T-006", "CAM-27", "2026-08-15T02:00:00Z");
  const mine = [...observationsOf("T-006"), recent].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp),
  );
  const t = tiger("T-006");
  return runEngine(
    { ...t, lastSeen: mine[mine.length - 1].timestamp },
    [...surveyExcluding([]), recent],
  );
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

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: "scn-normal",
    title: "Normal movement",
    description:
      "T-002 (Maya) detected within her established core home range. No detector fires — NORMAL.",
    emoji: "🟢",
    primaryType: null,
    run: normalMovement,
  },
  {
    id: "scn-range-shift",
    title: "Range shift",
    description:
      "T-001 (Raj) observed well outside his historical activity area before any settlement contact.",
    emoji: "🚨",
    primaryType: "range_shift",
    run: rangeShift,
  },
  {
    id: "scn-village",
    title: "Village proximity",
    description:
      "T-006 (Shanti) captured at a village-adjacent station (South Road). Monitoring alert — not a prediction of conflict.",
    emoji: "🚨",
    primaryType: "village_proximity",
    run: villageProximity,
  },
  {
    id: "scn-new-station",
    title: "New camera station",
    description:
      "T-004 (Kali) first captured at CAM-14, inside her established range. Routine low-severity signal.",
    emoji: "⚠️",
    primaryType: "new_station",
    run: newStation,
  },
  {
    id: "scn-absence",
    title: "Prolonged absence",
    description:
      "T-003 (Bheem) not detected for 16 days against a typical 2–4 day interval. Absence requires verification, not conclusions.",
    emoji: "⚠️",
    primaryType: "prolonged_absence",
    run: prolongedAbsence,
  },
  {
    id: "scn-combined",
    title: "Combined high priority",
    description:
      "T-001's full seeded story — range shift + village proximity + new station — combining into one critical monitoring view.",
    emoji: "🚨",
    primaryType: "village_proximity",
    run: combinedHigh,
  },
];

/** Run every scenario once (used by the /alerts demo section + tests). */
export function runAllScenarios(): ScenarioResult[] {
  return DEMO_SCENARIOS.map((s) => s.run());
}
