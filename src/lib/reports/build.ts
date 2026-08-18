/**
 * Server-side report assembly — the only place that touches the store
 * for reports. Loads the current data, filters it by the requested
 * period / individual, and produces the full export payload (structured
 * report, plain text, occupancy CSV, overlap CSV, GeoJSON, alert CSV,
 * movement CSV). Pure downstream (report.ts) so the shape is testable.
 */
import { store } from "@/lib/data";
import { computeOccupancy, computeRangeOverlaps, occupancyCsv, occupancyGeoJson, overlapCsv } from "@/lib/occupancy/occupancy";
import { scanIntake } from "@/lib/pipeline/real/intake-hygiene";
import {
  buildDemoIntakeFiles,
  SURVEY_START_MS,
} from "@/lib/quality/intake-demo";
import {
  alertsCsv,
  buildForestReport,
  computeMovementDeviations,
  movementsCsv,
  reportToText,
  type ForestReport,
  type ReportOptions,
} from "./report";

export interface GeneratedReportPayload {
  options: ReportOptions;
  report: ForestReport;
  text: string;
  occupancyCsv: string;
  overlapCsv: string;
  geojson: string;
  alertsCsv: string;
  movementsCsv: string;
}

const DAY_MS = 86_400_000;

export async function loadAndBuild(options: ReportOptions): Promise<GeneratedReportPayload> {
  const [tigers, allObservations, stations, alerts] = await Promise.all([
    store.tigers.list(),
    store.observations.list(),
    store.cameraStations.list(),
    store.alerts.list(),
  ]);

  const now = Date.now();
  const periodFrom =
    options.periodDays > 0 ? new Date(now - options.periodDays * DAY_MS).toISOString() : null;

  // In-scope observations (period + individual).
  const observations = allObservations.filter((o) => {
    if (periodFrom !== null && o.timestamp < periodFrom) return false;
    if (options.tigerId !== "all" && o.tigerId !== options.tigerId) return false;
    return true;
  });
  // Same period, ALL tigers — overlap partners for single-tiger reports.
  const periodObservations =
    periodFrom !== null
      ? allObservations.filter((o) => o.timestamp >= periodFrom)
      : allObservations;
  // Pre-period history — the movement baseline (first capture at a never-used
  // station / centroid displacement only mean something against this).
  const prePeriodObservations =
    periodFrom !== null
      ? allObservations.filter((o) => o.timestamp < periodFrom)
      : [];

  const intakeReport = scanIntake(buildDemoIntakeFiles(), {
    minTimestampMs: SURVEY_START_MS,
  });

  const report = buildForestReport(
    {
      tigers,
      observations,
      periodObservations,
      prePeriodObservations,
      alerts,
      stations,
      intakeReport,
    },
    options,
  );

  // Occupancy exports reuse the occupancy module's serializers over the
  // SAME filtered observations the report section shows — one source of
  // truth for the per-tiger numbers.
  const scopedTigers =
    options.tigerId === "all" ? tigers : tigers.filter((t) => t.id === options.tigerId);
  const occupancy = computeOccupancy(observations, scopedTigers);
  const occupancyReport = {
    generatedAt: report.meta.generatedAt,
    tigers: occupancy,
    overlaps: computeRangeOverlaps(occupancy),
  };

  const scopedAlerts = alerts.filter(
    (a) => options.tigerId === "all" || a.tigerId === options.tigerId,
  );
  const devs = computeMovementDeviations(scopedTigers, observations, prePeriodObservations);

  return {
    options,
    report,
    text: reportToText(report),
    occupancyCsv: options.include.occupancy ? occupancyCsv(occupancyReport) : "",
    overlapCsv: options.include.occupancy ? overlapCsv(occupancyReport) : "",
    geojson: options.include.occupancy ? occupancyGeoJson(occupancyReport) : "",
    alertsCsv: options.include.alerts ? alertsCsv(scopedAlerts) : "",
    movementsCsv: options.include.movements ? movementsCsv(devs) : "",
  };
}
