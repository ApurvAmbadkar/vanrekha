import type { DataStore } from "@/lib/data/types";
import type {
  Alert,
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
import { DEFAULT_ANOMALY_CONFIG, type AnomalyConfig } from "./config";
import { runDetectors } from "./detectors";
import type { DetectorFinding } from "./detectors";
import {
  combinedSeverity,
  hasMultipleSignals,
  scoreFor,
} from "./scoring";
import type { AnomalyEngine } from "./types";

export interface AnomalyInput {
  tigers: Tiger[];
  stations: CameraStation[];
  observations: Observation[];
  /** Open alerts act as dedup keys; resolved/acknowledged ones do not. */
  existingAlerts: Alert[];
}

export interface AnomalyOptions {
  config?: Partial<AnomalyConfig>;
}

/**
 * Pure, synchronous anomaly detection — the heart of the engine.
 *
 * Modular detectors answer one question each:
 *  - range_shift          recent sightings outside the historical range
 *  - new_station          first-ever sighting at a camera
 *  - village_proximity    sighting near a settlement boundary
 *  - prolonged_absence    no detection within the typical interval
 *  - unusual_movement     a displacement step far above the typical step
 *
 * Findings are combined into an anomaly score (0–100 monitoring
 * priority) and a severity; every alert carries an explanation and
 * evidence. Deterministic and unit-testable. The async engine wrapper
 * below reads from a store, calls this, and persists the results.
 */
export function detectAnomalies(
  input: AnomalyInput,
  now: Date = new Date(),
  options: AnomalyOptions = {},
): Alert[] {
  const cfg: AnomalyConfig = { ...DEFAULT_ANOMALY_CONFIG, ...options.config };
  const { tigers, stations, observations, existingAlerts } = input;
  const stationById = new Map(stations.map((s) => [s.id, s]));

  // One-shot facts (station-scoped) are recorded forever once an alert
  // exists in ANY status — acknowledging/resolving them doesn't re-raise
  // the same historical fact. Persistent conditions (absence, range
  // shift, unusual movement) re-alert when resolved while the condition
  // still holds, so we only dedup those against OPEN alerts.
  const STATION_SCOPED: Alert["type"][] = [
    "new_station",
    "village_proximity",
    "unusual_movement",
  ];
  const allFingerprints = new Set(existingAlerts.map(alertFingerprint));
  const open = new Set(
    existingAlerts
      .filter((a) => a.status === "open")
      .map((a) => alertFingerprint(a)),
  );
  const created: Alert[] = [];
  const seen = new Set<string>();
  // Millisecond precision so ids can't collide across runs that happen
  // in the same second (e.g. pipeline run + anomaly run back-to-back).
  const ts = now.toISOString().replace(/\D/g, "").slice(0, 17);
  let counter = 0;

  const push = (alert: Omit<Alert, "id" | "status">) => {
    const full: Alert = { id: `ALR-${ts}-${counter++}`, status: "open", ...alert };
    const fp = alertFingerprint(full);
    const dedup = STATION_SCOPED.includes(full.type) ? allFingerprints : open;
    if (dedup.has(fp) || seen.has(fp)) return;
    seen.add(fp);
    created.push(full);
  };

  const byTiger = new Map<string, Observation[]>();
  // Survey-effort record: a station's first-ever observation (ANY tiger,
  // including non-tiger captures) dates its activation on the network.
  const stationFirstSeen = new Map<string, string>();
  let surveyLastActive: string | null = null;
  for (const obs of observations) {
    if (obs.tigerId) {
      const list = byTiger.get(obs.tigerId) ?? [];
      list.push(obs);
      byTiger.set(obs.tigerId, list);
    }
    const first = stationFirstSeen.get(obs.cameraId);
    if (!first || obs.timestamp < first) stationFirstSeen.set(obs.cameraId, obs.timestamp);
    if (!surveyLastActive || obs.timestamp > surveyLastActive) {
      surveyLastActive = obs.timestamp;
    }
  }

  for (const tiger of tigers) {
    const mine = (byTiger.get(tiger.id) ?? []).sort((a, b) =>
      a.timestamp.localeCompare(b.timestamp),
    );
    if (mine.length === 0) continue;

    // Every detector evaluates the same tiger history independently.
    const findings = runDetectors({
      tiger,
      mine,
      stationById,
      stationFirstSeen,
      surveyLastActive,
      now,
      cfg,
    });
    const fired = findings.filter((f) => f.detected);
    if (fired.length === 0) continue;

    const score = scoreFor(findings);
    const severity = combinedSeverity(findings);
    const combined = hasMultipleSignals(findings);

    for (const finding of fired) {
      if (!finding.payload) continue;
      const explanation = combined
        ? `${finding.explanation} Multiple unusual spatial signals were detected for this tiger — the anomaly score reflects their combined weight.`
        : finding.explanation;
      const evidence = combined
        ? [
            ...finding.evidence,
            ...fired
              .filter((f) => f !== finding && f.type !== finding.type)
              .map((f) => `Co-occurring signal: ${f.type.replace(/_/g, " ")}`),
          ]
        : finding.evidence;

      push({
        ...finding.payload,
        severity,
        score,
        explanation,
        evidence,
      });
    }
  }

  return created;
}

/** Stable dedup key so repeated runs don't spam the same alert. */
function alertFingerprint(alert: Alert): string {
  return `${alert.tigerId ?? "system"}|${alert.type}|${alert.stationId ?? ""}`;
}

/** Export a typed helper for tests/UI: findings → explanation summary. */
export function summarizeFindings(findings: DetectorFinding[]): {
  score: number;
  severity: Alert["severity"];
  firedTypes: Alert["type"][];
} {
  return {
    score: scoreFor(findings),
    severity: combinedSeverity(findings),
    firedTypes: findings.filter((f) => f.detected).map((f) => f.type),
  };
}

/**
 * Store-backed engine: reads observation history, detects anomalies,
 * persists new alerts. Idempotent per (tiger, type, station) while an
 * alert stays open.
 */
export class MovementAnomalyEngine implements AnomalyEngine {
  constructor(
    private readonly store: DataStore,
    private readonly options: AnomalyOptions = {},
  ) {}

  async run(now: Date = new Date()): Promise<Alert[]> {
    const [tigers, stations, observations, alerts] = await Promise.all([
      this.store.tigers.list(),
      this.store.cameraStations.list(),
      this.store.observations.list(),
      this.store.alerts.list(),
    ]);

    const created = detectAnomalies(
      { tigers, stations, observations, existingAlerts: alerts },
      now,
      this.options,
    );
    for (const alert of created) {
      await this.store.alerts.create(alert);
    }
    return created;
  }
}
