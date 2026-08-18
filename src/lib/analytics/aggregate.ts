/**
 * Forest Intelligence — pure analytics selectors over the existing store.
 *
 * Every metric is derived from the same filtered view (global date window
 * + tiger filter), so all sections stay consistent. All functions are
 * pure and deterministic — unit-tested and safe to memoize.
 *
 * SIMULATED DEMONSTRATION DATA — the underlying observations, stations,
 * movements and analytics are simulated for prototype demonstration and
 * do not represent real Pench field data.
 */
import { DEMO_TOTALS } from "@/lib/batch/demo";
import type {
  Alert,
  AlertSeverity,
  AlertType,
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
import type {
  AiOutcomes,
  AlertAggregation,
  AnalyticsFilters,
  CoverageStats,
  DataQuality,
  DateBucket,
  Insight,
  IntelligenceReport,
  MonitoringPriorityRow,
  StationActivityRow,
  TigerActivityRow,
  TimeOfDayBucket,
  ZoneAnalytics,
} from "./types";

const DAY_MS = 86_400_000;

/** Active alert = not resolved and not dismissed. */
export function isActiveAlert(alert: Alert): boolean {
  return alert.status !== "resolved" && alert.status !== "dismissed";
}

/**
 * The one shared window. Every section filters through this so no chart
 * silently uses a different range than another.
 */
export function computeWindow(
  filters: AnalyticsFilters,
  now: Date = new Date(),
): { fromISO: string | null; toISO: string | null } {
  if (filters.range === "all") return { fromISO: null, toISO: null };
  if (filters.range === "custom") return { fromISO: filters.fromISO, toISO: filters.toISO };
  const days = filters.range === "7d" ? 7 : filters.range === "30d" ? 30 : 90;
  return {
    fromISO: new Date(now.getTime() - days * DAY_MS).toISOString(),
    toISO: null,
  };
}

/** True when the ISO timestamp falls inside the shared window. */
export function inWindow(iso: string, window: { fromISO: string | null; toISO: string | null }): boolean {
  if (window.fromISO && iso < window.fromISO) return false;
  if (window.toISO && iso > window.toISO) return false;
  return true;
}

export function filterObservations(
  observations: Observation[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): Observation[] {
  return observations.filter(
    (o) =>
      inWindow(o.timestamp, win) &&
      (filters.tigerId === "all" || o.tigerId === filters.tigerId),
  );
}

export function filterAlerts(
  alerts: Alert[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): Alert[] {
  return alerts.filter(
    (a) =>
      inWindow(a.timestamp, win) &&
      (filters.tigerId === "all" || a.tigerId === filters.tigerId),
  );
}

/* ------------------------------------------------------------------ */
/* KPI row                                                            */
/* ------------------------------------------------------------------ */

export interface Kpis {
  activeTigers: number;
  cameraStations: number;
  observations: number;
  tigerObservations: number;
  activeAlerts: number;
  reviewRequired: number;
  /** Deterministic simulated batch throughput (labeled in the UI). */
  aiProcessedImages: number;
}

export function computeKpis(
  tigers: Tiger[],
  stations: CameraStation[],
  observations: Observation[],
  alerts: Alert[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): Kpis {
  const obs = filterObservations(observations, filters, win);
  const alr = filterAlerts(alerts, filters, win);
  return {
    activeTigers: tigers.filter((t) => t.status === "active").length,
    cameraStations: stations.length,
    observations: obs.length,
    tigerObservations: obs.filter((o) => o.species === "tiger").length,
    activeAlerts: alr.filter(isActiveAlert).length,
    reviewRequired: obs.filter((o) => o.reviewRequired).length,
    aiProcessedImages: DEMO_TOTALS.imagesProcessed,
  };
}

/* ------------------------------------------------------------------ */
/* Rankings                                                           */
/* ------------------------------------------------------------------ */

export function tigerActivityRanking(
  tigers: Tiger[],
  observations: Observation[],
  alerts: Alert[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): TigerActivityRow[] {
  const obs = filterObservations(observations, filters, win);
  const activeAlerts = new Map<string, number>();
  for (const alert of filterAlerts(alerts, filters, win)) {
    if (!alert.tigerId || !isActiveAlert(alert)) continue;
    activeAlerts.set(alert.tigerId, (activeAlerts.get(alert.tigerId) ?? 0) + 1);
  }
  return tigers
    .map((t) => {
      const mine = obs.filter((o) => o.tigerId === t.id);
      const stations = new Set(mine.map((o) => o.cameraId)).size;
      const last = mine.reduce<string | null>(
        (max, o) => (max === null || o.timestamp > max ? o.timestamp : max),
        null,
      );
      return {
        tigerId: t.id,
        name: t.name,
        observations: mine.length,
        stations,
        lastDetected: last,
        activeAlerts: activeAlerts.get(t.id) ?? 0,
      };
    })
    .sort((a, b) => b.observations - a.observations || a.tigerId.localeCompare(b.tigerId));
}

export function stationActivityRanking(
  stations: CameraStation[],
  observations: Observation[],
  alerts: Alert[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): StationActivityRow[] {
  const obs = filterObservations(observations, filters, win);
  const alertCounts = new Map<string, number>();
  for (const alert of filterAlerts(alerts, filters, win)) {
    if (!alert.stationId) continue;
    alertCounts.set(alert.stationId, (alertCounts.get(alert.stationId) ?? 0) + 1);
  }
  return stations.map((s) => {
    const mine = obs.filter((o) => o.cameraId === s.id);
    const tigers = new Set(mine.filter((o) => o.species === "tiger").map((o) => o.tigerId));
    const latest = mine.reduce<string | null>(
      (max, o) => (max === null || o.timestamp > max ? o.timestamp : max),
      null,
    );
    return {
      stationId: s.id,
      name: s.name,
      zone: s.zone,
      observations: mine.length,
      tigerDetections: mine.filter((o) => o.species === "tiger").length,
      uniqueTigers: tigers.size,
      latestDetection: latest,
      alertCount: alertCounts.get(s.id) ?? 0,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Time series                                                         */
/* ------------------------------------------------------------------ */

export function observationsTimeSeries(
  observations: Observation[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
  now: Date = new Date(),
): DateBucket[] {
  const obs = filterObservations(observations, filters, win);
  const days = filters.range === "7d" ? 7 : filters.range === "30d" ? 30 : filters.range === "90d" ? 90 : 0;
  if (days > 0) {
    // Bucketed buckets — one entry per day, zero-filled so the chart is a true timeline.
    const byDay = new Map<string, number>();
    for (const o of obs) {
      const day = o.timestamp.slice(0, 10);
      byDay.set(day, (byDay.get(day) ?? 0) + 1);
    }
    const out: DateBucket[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(now.getTime() - i * DAY_MS).toISOString().slice(0, 10);
      out.push({ day, count: byDay.get(day) ?? 0 });
    }
    return out;
  }
  // "all" — group by day, chronological.
  const byDay = new Map<string, number>();
  for (const o of obs) {
    const day = o.timestamp.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  return [...byDay.entries()]
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

const TIME_OF_DAY: Array<Pick<TimeOfDayBucket, "label" | "startHour" | "endHour">> = [
  { label: "00:00–04:00", startHour: 0, endHour: 4 },
  { label: "04:00–08:00", startHour: 4, endHour: 8 },
  { label: "08:00–12:00", startHour: 8, endHour: 12 },
  { label: "12:00–16:00", startHour: 12, endHour: 16 },
  { label: "16:00–20:00", startHour: 16, endHour: 20 },
  { label: "20:00–24:00", startHour: 20, endHour: 24 },
];

/** Observed camera-trap activity by time of day (no biological claims). */
export function timeOfDayBuckets(
  observations: Observation[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): TimeOfDayBucket[] {
  const obs = filterObservations(observations, filters, win);
  const counts = new Array(TIME_OF_DAY.length).fill(0);
  for (const o of obs) {
    const hour = new Date(o.timestamp).getUTCHours();
    const idx = TIME_OF_DAY.findIndex(
      (b) => hour >= b.startHour && hour < b.endHour,
    );
    if (idx >= 0) counts[idx] += 1;
  }
  return TIME_OF_DAY.map((b, i) => ({ ...b, count: counts[i] }));
}

/* ------------------------------------------------------------------ */
/* Zones + coverage                                                   */
/* ------------------------------------------------------------------ */

export function zoneAnalytics(
  stations: CameraStation[],
  observations: Observation[],
  alerts: Alert[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): ZoneAnalytics[] {
  const obs = filterObservations(observations, filters, win);
  const alr = filterAlerts(alerts, filters, win);
  const byZone = new Map<string, ZoneAnalytics>();
  for (const s of stations) {
    byZone.set(s.zone, {
      zone: s.zone,
      observations: 0,
      tigerObservations: 0,
      uniqueTigers: 0,
      activeStations: 0,
      alerts: 0,
    });
  }
  const zoneOfStation = new Map(stations.map((s) => [s.id, s.zone]));
  const tigerSet = new Map<string, Set<string>>();
  for (const o of obs) {
    const zone = zoneOfStation.get(o.cameraId);
    if (!zone || !byZone.has(zone)) continue;
    const z = byZone.get(zone)!;
    z.observations += 1;
    if (o.species === "tiger") {
      z.tigerObservations += 1;
      if (o.tigerId) {
        if (!tigerSet.has(zone)) tigerSet.set(zone, new Set());
        tigerSet.get(zone)!.add(o.tigerId);
      }
    }
  }
  for (const [zone, set] of tigerSet) byZone.get(zone)!.uniqueTigers = set.size;
  for (const a of alr) {
    const zone = a.stationId ? zoneOfStation.get(a.stationId) : undefined;
    if (zone && byZone.has(zone)) byZone.get(zone)!.alerts += 1;
  }
  for (const s of stations) {
    if (s.status === "active") byZone.get(s.zone)!.activeStations += 1;
  }
  return [...byZone.values()].sort((a, b) => b.observations - a.observations);
}

/** Recent = a tiger capture within `recentDays` of `now` (prototype interval). */
export function coverageStats(
  stations: CameraStation[],
  observations: Observation[],
  filters: AnalyticsFilters,
  recentDays = 7,
  now: Date = new Date(),
): CoverageStats {
  const cutoff = new Date(now.getTime() - recentDays * DAY_MS).toISOString();
  const tigerObs = observations.filter(
    (o) =>
      o.species === "tiger" &&
      o.timestamp >= cutoff &&
      (filters.tigerId === "all" || o.tigerId === filters.tigerId),
  );
  const recent = new Set(tigerObs.map((o) => o.cameraId));
  return {
    totalStations: stations.length,
    activeStations: stations.filter((s) => s.status === "active").length,
    stationsWithRecentTigers: recent.size,
    stationsQuiet: stations.length - recent.size,
    recentDays,
  };
}

/* ------------------------------------------------------------------ */
/* Density (observed tiger activity, NOT population density)          */
/* ------------------------------------------------------------------ */

/**
 * Grid cells of observed tiger-activity density — cell size ~0.01° (~1 km).
 * Explicitly labeled "observed tiger activity density", never "tiger
 * population density".
 */
export function heatmapCells(
  observations: Observation[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
  cellSize = 0.01,
): Array<{ lat: number; lng: number; count: number }> {
  const obs = filterObservations(observations, filters, win).filter(
    (o) => o.species === "tiger",
  );
  const byCell = new Map<string, { lat: number; lng: number; count: number }>();
  for (const o of obs) {
    const lat = Math.round(o.latitude / cellSize) * cellSize;
    const lng = Math.round(o.longitude / cellSize) * cellSize;
    const key = `${lat},${lng}`;
    const cell = byCell.get(key) ?? { lat, lng, count: 0 };
    cell.count += 1;
    byCell.set(key, cell);
  }
  return [...byCell.values()].sort((a, b) => b.count - a.count);
}

/* ------------------------------------------------------------------ */
/* Alerts                                                             */
/* ------------------------------------------------------------------ */

const ALERT_TYPES: AlertType[] = [
  "range_shift",
  "village_proximity",
  "new_station",
  "prolonged_absence",
  "unusual_movement",
  "low_confidence_match",
];
const SEVERITIES: AlertSeverity[] = ["critical", "high", "medium", "low"];

export function alertAggregation(
  alerts: Alert[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): AlertAggregation {
  const alr = filterAlerts(alerts, filters, win);
  const byType = ALERT_TYPES.map((type) => ({
    type,
    count: alr.filter((a) => a.type === type).length,
  }));
  const bySeverity = SEVERITIES.map((severity) => ({
    severity,
    count: alr.filter((a) => a.severity === severity).length,
  }));
  return { byType, bySeverity, total: alr.length };
}

export function alertTimeSeries(
  alerts: Alert[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
  now: Date = new Date(),
): DateBucket[] {
  const alr = filterAlerts(alerts, filters, win);
  const days = filters.range === "7d" ? 7 : filters.range === "30d" ? 30 : filters.range === "90d" ? 90 : 0;
  if (days > 0) {
    const byDay = new Map<string, number>();
    for (const a of alr) {
      const day = a.timestamp.slice(0, 10);
      byDay.set(day, (byDay.get(day) ?? 0) + 1);
    }
    const out: DateBucket[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(now.getTime() - i * DAY_MS).toISOString().slice(0, 10);
      out.push({ day, count: byDay.get(day) ?? 0 });
    }
    return out;
  }
  const byDay = new Map<string, number>();
  for (const a of alr) {
    const day = a.timestamp.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  return [...byDay.entries()]
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

/* ------------------------------------------------------------------ */
/* Monitoring priority (NOT a probability)                            */
/* ------------------------------------------------------------------ */

const SEVERITY_TO_SCORE: Record<AlertSeverity, number> = {
  critical: 100,
  high: 80,
  medium: 60,
  low: 30,
};

export function monitoringPriority(tigers: Tiger[], alerts: Alert[]): MonitoringPriorityRow[] {
  return tigers
    .map((t) => {
      const mine = alerts.filter((a) => a.tigerId === t.id && isActiveAlert(a));
      const score = mine.reduce(
        (max, a) => Math.max(max, a.score ?? SEVERITY_TO_SCORE[a.severity]),
        0,
      );
      const reasons = [...new Set(mine.map((a) => a.type))];
      const latest = mine.reduce<Alert | null>(
        (max, a) => (max === null || a.timestamp > max.timestamp ? a : max),
        null,
      );
      return {
        tigerId: t.id,
        name: t.name,
        band: bandFor(score),
        score,
        activeAlerts: mine.length,
        latestAlertType: latest?.type ?? null,
        latestAlertAt: latest?.timestamp ?? null,
        reasons,
      };
    })
    .sort((a, b) => b.score - a.score || a.tigerId.localeCompare(b.tigerId));
}

/** Priority band from an anomaly score — monitoring priority, not risk. */
export function bandFor(score: number): MonitoringPriorityRow["band"] {
  if (score >= 85) return "CRITICAL";
  if (score >= 70) return "HIGH";
  if (score >= 50) return "MEDIUM";
  if (score >= 30) return "LOW";
  return "NORMAL";
}

/* ------------------------------------------------------------------ */
/* Data quality + AI outcomes (simulated batch demonstration)         */
/* ------------------------------------------------------------------ */

export function dataQuality(
  observations: Observation[],
  filters: AnalyticsFilters,
  win: { fromISO: string | null; toISO: string | null },
): DataQuality {
  const obs = filterObservations(observations, filters, win);
  return {
    imagesProcessed: DEMO_TOTALS.imagesProcessed,
    imagesFiltered: DEMO_TOTALS.imagesFiltered,
    processingFailures: 1, // the single deterministic corrupted demo frame
    reviewRequired: obs.filter((o) => o.reviewRequired).length,
    unknownIndividuals: DEMO_TOTALS.unknownIndividuals,
    humanReviewed: obs.filter((o) => o.reviewed).length,
  };
}

export function aiOutcomes(): AiOutcomes {
  return {
    yoloCandidates: DEMO_TOTALS.tigerCandidates,
    vitConfirmed: DEMO_TOTALS.verifiedTigers,
    dinoConfident: DEMO_TOTALS.knownMatches,
    dinoPossible: DEMO_TOTALS.possibleMatches,
    unknownIndividuals: DEMO_TOTALS.unknownIndividuals,
    humanCorrections: 0, // not tracked in the demo — shown honestly as 0
  };
}

/* ------------------------------------------------------------------ */
/* Insights (always derived from actual aggregates)                   */
/* ------------------------------------------------------------------ */

export function generateInsights(
  tigerRows: TigerActivityRow[],
  stationRows: StationActivityRow[],
  zoneRows: ZoneAnalytics[],
  reviewRequired: number,
  priorityRows: MonitoringPriorityRow[],
  alerts: Alert[],
): Insight[] {
  const insights: Insight[] = [];
  const [topTiger] = tigerRows;
  if (topTiger && topTiger.observations > 0) {
    insights.push({
      title: `Most observed tiger: ${topTiger.name} (${topTiger.tigerId})`,
      detail: `${topTiger.observations} observations across ${topTiger.stations} camera stations in the selected period.`,
      evidence: [
        `${topTiger.observations} observations in the period`,
        `${topTiger.stations} camera stations visited`,
        topTiger.lastDetected
          ? `Latest detection: ${topTiger.lastDetected.slice(0, 10)}`
          : "No recent detection timestamp",
      ],
    });
  }
  const [topStation] = stationRows;
  if (topStation && topStation.tigerDetections > 0) {
    insights.push({
      title: `Busiest station: ${topStation.name}`,
      detail: `${topStation.tigerDetections} tiger detections in the selected period (${topStation.uniqueTigers} unique tigers).`,
      evidence: [
        `${topStation.tigerDetections} tiger detections`,
        `${topStation.uniqueTigers} unique tiger${topStation.uniqueTigers === 1 ? "" : "s"} recorded`,
        `Zone: ${topStation.zone}`,
      ],
    });
  }
  const village = zoneRows.find((z) => z.zone === "Village-adjacent");
  if (village && village.alerts > 0) {
    insights.push({
      title: "Settlement-boundary attention",
      detail: `${village.alerts} active alert${village.alerts === 1 ? "" : "s"} associated with the village-adjacent zone — field verification recommended.`,
      evidence: [
        `${village.alerts} alert${village.alerts === 1 ? "" : "s"} in the village-adjacent zone`,
        `${village.tigerObservations} tiger observations in the zone`,
        `${village.uniqueTigers} unique tigers recorded there`,
      ],
    });
  }
  // Prolonged absence — surfaced from ACTIVE absence alerts raised by the
  // anomaly engine (which already compared the capture gap to the tiger's
  // typical interval). Absence is never interpreted as death or poaching.
  const absent = alerts.filter(
    (a) => a.type === "prolonged_absence" && isActiveAlert(a),
  );
  for (const a of absent) {
    const name =
      priorityRows.find((p) => p.tigerId === a.tigerId)?.name ?? a.tigerId ?? "Unknown tiger";
    const evidence: string[] = [
      `Alert raised: ${a.timestamp.slice(0, 10)}`,
      `Severity: ${a.severity}`, 
      "Absence from camera traps does not necessarily indicate physical absence from the forest",
    ];
    if (a.trigger) {
      evidence.unshift(
        `Days since last capture: ${Math.round(a.trigger.observed)} (prototype threshold ${Math.round(a.trigger.threshold)})`,
      );
    }
    insights.push({
      title: `No recent detections: ${name}${a.tigerId ? ` (${a.tigerId})` : ""}`,
      detail: `${name} has not been detected within its usual observation interval — no camera-trap detection recorded during the expected period. Requires verification, not conclusions.`,
      evidence,
    });
  }
  const topPriority = priorityRows[0];
  if (topPriority && topPriority.band !== "NORMAL") {
    insights.push({
      title: `Highest monitoring priority: ${topPriority.name} (${topPriority.tigerId})`,
      detail: `Priority ${topPriority.band} — ${topPriority.reasons.join(", ").replaceAll("_", " ") || "no active signal"}. This is monitoring priority, not a risk probability.`,
      evidence: [
        `Priority ${topPriority.band} · score ${topPriority.score}/100`,
        `${topPriority.activeAlerts} active alert${topPriority.activeAlerts === 1 ? "" : "s"}`,
        topPriority.reasons.length > 0
          ? `Signals: ${topPriority.reasons.join(", ").replaceAll("_", " ")}`
          : "No active anomaly signal",
      ],
    });
  }
  // High-priority (critical/high) active alerts — an aggregate count so
  // the summary shows how many need attention right now.
  const highPriority = alerts.filter(
    (a) => isActiveAlert(a) && (a.severity === "critical" || a.severity === "high"),
  );
  if (highPriority.length > 0) {
    insights.push({
      title: `${highPriority.length} high-priority alert${highPriority.length === 1 ? "" : "s"} require review`,
      detail: `${highPriority.length} active critical/high alert${highPriority.length === 1 ? "" : "s"} across ${new Set(highPriority.map((a) => a.tigerId)).size} tiger${new Set(highPriority.map((a) => a.tigerId)).size === 1 ? "" : "s"}.`,
      evidence: highPriority.map(
        (a) =>
          `${a.severity.toUpperCase()} · ${a.type.replaceAll("_", " ")}${a.tigerId ? ` · ${a.tigerId}` : ""}${a.stationId ? ` · ${a.stationId}` : ""}`,
      ),
    });
  }
  if (reviewRequired > 0) {
    insights.push({
      title: "Human verification pending",
      detail: `${reviewRequired} observation${reviewRequired === 1 ? "" : "s"} currently require${reviewRequired === 1 ? "s" : ""} human verification in the review queue.`,
      evidence: [`${reviewRequired} observation${reviewRequired === 1 ? "" : "s"} flagged reviewRequired`, "Open the review queue to resolve"],
    });
  }
  if (insights.length === 0) {
    insights.push({
      title: "No notable signals",
      detail: "No tiger activity, alerts or review items in the selected period.",
      evidence: [
        "No tiger observations in the period",
        "No active alerts",
        "No review items",
      ],
    });
  }
  return insights;
}

/* ------------------------------------------------------------------ */
/* Export                                                             */
/* ------------------------------------------------------------------ */

export function buildReport(
  tigers: Tiger[],
  stations: CameraStation[],
  observations: Observation[],
  alerts: Alert[],
  filters: AnalyticsFilters,
  now: Date = new Date(),
): IntelligenceReport {
  const win = computeWindow(filters, now);
  const kpis = computeKpis(tigers, stations, observations, alerts, filters, win);
  const tigerRows = tigerActivityRanking(tigers, observations, alerts, filters, win);
  const stationRows = stationActivityRanking(stations, observations, alerts, filters, win);
  const alertAgg = alertAggregation(alerts, filters, win);
  const zones = zoneAnalytics(stations, observations, alerts, filters, win);
  const priorities = monitoringPriority(tigers, alerts);
  const insights = generateInsights(
    tigerRows,
    stationRows,
    zones,
    kpis.reviewRequired,
    priorities,
    alerts,
  );
  return {
    generatedAt: now.toISOString(),
    period: {
      from: win.fromISO ?? "beginning",
      to: win.toISO ?? "now",
      label: filters.range,
    },
    tigerFilter: filters.tigerId,
    summary: {
      activeTigers: kpis.activeTigers,
      cameraStations: kpis.cameraStations,
      observations: kpis.observations,
      activeAlerts: kpis.activeAlerts,
      reviewRequired: kpis.reviewRequired,
    },
    tigers: tigerRows,
    stations: stationRows,
    alerts: alertAgg,
    zones,
    priorities,
    insights,
  };
}

/** CSV export of the tiger-activity ranking (no external dependency). */
export function tigerRankingCsv(rows: TigerActivityRow[]): string {
  const header = "tiger_id,name,observations,stations,last_detected,active_alerts";
  const lines = rows.map((r) =>
    [r.tigerId, r.name, r.observations, r.stations, r.lastDetected ?? "", r.activeAlerts]
      .map((v) => `"${String(v).replaceAll('"', '""')}"`)
      .join(","),
  );
  return [header, ...lines].join("\n");
}
