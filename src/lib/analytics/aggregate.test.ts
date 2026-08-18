import { describe, expect, it } from "vitest";
import type { Alert, CameraStation, Observation, Tiger } from "@/lib/types";
import {
  aiOutcomes,
  alertAggregation,
  alertTimeSeries,
  bandFor,
  buildReport,
  computeKpis,
  computeWindow,
  coverageStats,
  dataQuality,
  filterObservations,
  generateInsights,
  heatmapCells,
  inWindow,
  monitoringPriority,
  observationsTimeSeries,
  stationActivityRanking,
  tigerActivityRanking,
  tigerRankingCsv,
  timeOfDayBuckets,
  zoneAnalytics,
} from "./aggregate";
import type { AnalyticsFilters } from "./types";

const NOW = new Date("2026-08-16T12:00:00Z");

function station(id: string, zone: string, lat: number, lng: number, status: CameraStation["status"] = "active", nearVillage = false): CameraStation {
  return { id, name: `Station ${id}`, zone, latitude: lat, longitude: lng, status, habitat: "Mixed", nearVillage };
}

function obs(
  id: string,
  tigerId: string | null,
  cameraId: string,
  timestamp: string,
  lat: number,
  lng: number,
  overrides: Partial<Observation> = {},
): Observation {
  return {
    id, tigerId, cameraId, timestamp, latitude: lat, longitude: lng,
    confidence: 0.92, visualSimilarity: 0.85, species: "tiger",
    reviewed: true, reviewRequired: false, ...overrides,
  };
}

function alert(overrides: Partial<Alert> = {}): Alert {
  return {
    id: "ALR-X", tigerId: "T-001", type: "range_shift", severity: "high",
    description: "test", timestamp: "2026-08-15T00:00:00Z", confidence: 0.9,
    status: "open", ...overrides,
  };
}

const STATIONS = [
  station("CAM-1", "Core", 21.71, 79.29),
  station("CAM-2", "Core", 21.72, 79.3),
  station("CAM-V", "Village-adjacent", 21.65, 79.25, "active", true),
  station("CAM-OFF", "Buffer", 21.7, 79.28, "offline"),
];

const TIGERS: Tiger[] = [
  { id: "T-001", name: "Raj", sex: "male", status: "active", firstSeen: "2025-03-01T00:00:00Z", lastSeen: "2026-08-15T00:00:00Z", confidence: 0.9 },
  { id: "T-002", name: "Maya", sex: "female", status: "active", firstSeen: "2025-06-01T00:00:00Z", lastSeen: "2026-08-15T00:00:00Z", confidence: 0.88 },
];

const OBSERVATIONS: Observation[] = [
  // T-001 recent core activity (within the 7-day window)
  obs("o1", "T-001", "CAM-1", "2026-08-10T02:00:00Z", 21.71, 79.29),
  obs("o2", "T-001", "CAM-1", "2026-08-12T03:00:00Z", 21.715, 79.29),
  obs("o3", "T-001", "CAM-1", "2026-08-15T01:58:00Z", 21.71, 79.29),
  // T-001 older history + village contact
  obs("o4", "T-001", "CAM-2", "2026-06-20T02:00:00Z", 21.72, 79.3),
  obs("o5", "T-001", "CAM-2", "2026-07-02T22:00:00Z", 21.72, 79.3),
  obs("o6", "T-001", "CAM-V", "2026-08-15T02:30:00Z", 21.65, 79.25),
  // T-002 recent activity
  obs("o7", "T-002", "CAM-2", "2026-08-14T23:00:00Z", 21.72, 79.3),
  obs("o8", "T-002", "CAM-2", "2026-08-15T05:00:00Z", 21.72, 79.3),
  // Non-tiger (deer) at CAM-1, slightly outside the 7-day window
  obs("o9", null, "CAM-1", "2026-08-08T10:00:00Z", 21.71, 79.29, { species: "deer", reviewed: false, reviewRequired: true }),
];

const ALERTS: Alert[] = [
  alert({ id: "a1", tigerId: "T-001", type: "range_shift", severity: "high", score: 80, stationId: "CAM-1", timestamp: "2026-08-15T01:58:00Z" }),
  alert({ id: "a2", tigerId: "T-001", type: "new_station", severity: "low", score: 30, stationId: "CAM-1", timestamp: "2026-08-10T03:12:00Z" }),
  alert({ id: "a3", tigerId: "T-001", type: "village_proximity", severity: "critical", timestamp: "2026-08-15T02:30:00Z", stationId: "CAM-V" }),
  alert({ id: "a4", tigerId: "T-002", type: "prolonged_absence", severity: "medium", score: 60, timestamp: "2026-08-14T00:00:00Z" }),
  alert({ id: "a5", tigerId: "T-002", type: "low_confidence_match", severity: "medium", status: "resolved", timestamp: "2026-08-05T00:00:00Z", stationId: "CAM-2" }),
];

function filters(range: AnalyticsFilters["range"], tigerId: string | "all" = "all", fromISO: string | null = null): AnalyticsFilters {
  return { range, fromISO, toISO: null, tigerId, alertType: "all" };
}

describe("computeWindow + inWindow", () => {
  it("derives the shared window from the range", () => {
    expect(computeWindow(filters("all"), NOW)).toEqual({ fromISO: null, toISO: null });
    const seven = computeWindow(filters("7d"), NOW);
    expect(seven.fromISO).toBe("2026-08-09T12:00:00.000Z");
    expect(inWindow("2026-08-15T00:00:00Z", seven)).toBe(true);
    expect(inWindow("2026-08-01T00:00:00Z", seven)).toBe(false);
  });

  it("uses custom from/to verbatim", () => {
    const win = computeWindow(filters("custom", "all", "2026-08-01T00:00:00Z"), NOW);
    expect(win.fromISO).toBe("2026-08-01T00:00:00Z");
  });
});

describe("computeKpis (1) + observation aggregation (2)", () => {
  it("computes KPIs from the filtered state", () => {
    const win = computeWindow(filters("all"), NOW);
    const k = computeKpis(TIGERS, STATIONS, OBSERVATIONS, ALERTS, filters("all"), win);
    expect(k.activeTigers).toBe(2);
    expect(k.cameraStations).toBe(4);
    expect(k.observations).toBe(9);
    expect(k.tigerObservations).toBe(8);
    expect(k.activeAlerts).toBe(4); // resolved low_confidence excluded
    expect(k.aiProcessedImages).toBe(38_421);
  });

  it("applies the date window to KPIs consistently", () => {
    const win = computeWindow(filters("7d"), NOW);
    const k = computeKpis(TIGERS, STATIONS, OBSERVATIONS, ALERTS, filters("7d"), win);
    expect(k.observations).toBe(6); // o1-o3, o6, o7, o8 (o4,o5,o9 excluded)
    expect(k.tigerObservations).toBe(6);
    expect(k.activeAlerts).toBe(4);
    expect(k.reviewRequired).toBe(0); // o9 is outside the window
  });

  it("filters by tiger everywhere", () => {
    const win = computeWindow(filters("all"), NOW);
    const k = computeKpis(TIGERS, STATIONS, OBSERVATIONS, ALERTS, filters("all", "T-002"), win);
    expect(k.observations).toBe(2);
    expect(k.tigerObservations).toBe(2);
  });

  it("returns zeros for empty input", () => {
    const win = computeWindow(filters("all"), NOW);
    const k = computeKpis([], [], [], [], filters("all"), win);
    expect(k.observations).toBe(0);
    expect(k.activeAlerts).toBe(0);
  });
});

describe("tigerActivityRanking (3)", () => {
  it("ranks tigers by observation count with station/alert context", () => {
    const win = computeWindow(filters("all"), NOW);
    const rows = tigerActivityRanking(TIGERS, OBSERVATIONS, ALERTS, filters("all"), win);
    expect(rows[0].tigerId).toBe("T-001");
    expect(rows[0].observations).toBe(6);
    expect(rows[0].stations).toBe(3);
    expect(rows[0].lastDetected).toBe("2026-08-15T02:30:00Z");
    expect(rows[0].activeAlerts).toBe(3);
    expect(rows[1].tigerId).toBe("T-002");
  });
});

describe("stationActivityRanking (4)", () => {
  it("computes per-station activity with unique tigers and alerts", () => {
    const win = computeWindow(filters("all"), NOW);
    const rows = stationActivityRanking(STATIONS, OBSERVATIONS, ALERTS, filters("all"), win);
    const cam1 = rows.find((r) => r.stationId === "CAM-1")!;
    expect(cam1.observations).toBe(4); // o1,o2,o3,o9
    expect(cam1.tigerDetections).toBe(3);
    expect(cam1.uniqueTigers).toBe(1);
    expect(cam1.alertCount).toBe(2); // a1 + a2
    const cam2 = rows.find((r) => r.stationId === "CAM-2")!;
    expect(cam2.observations).toBe(4); // o4, o5, o7, o8
    expect(cam2.tigerDetections).toBe(4);
    expect(cam2.uniqueTigers).toBe(2);
    expect(cam2.alertCount).toBe(1); // a5
    const off = rows.find((r) => r.stationId === "CAM-OFF")!;
    expect(off.observations).toBe(0);
    expect(off.latestDetection).toBeNull();
  });
});

describe("time series (5) + time of day (6)", () => {
  it("produces a zero-filled 7-day timeline", () => {
    const win = computeWindow(filters("7d"), NOW);
    const series = observationsTimeSeries(OBSERVATIONS, filters("7d"), win, NOW);
    expect(series).toHaveLength(7);
    expect(series[series.length - 1].day).toBe("2026-08-16");
    const total = series.reduce((s, b) => s + b.count, 0);
    expect(total).toBe(6);
  });

  it("groups by day for all-time", () => {
    const win = computeWindow(filters("all"), NOW);
    const series = observationsTimeSeries(OBSERVATIONS, filters("all"), win, NOW);
    expect(series.map((b) => b.day)).toContain("2026-08-15");
    expect(series.find((b) => b.day === "2026-08-15")!.count).toBe(3);
  });

  it("buckets observed camera-trap activity by time of day", () => {
    const win = computeWindow(filters("all"), NOW);
    const buckets = timeOfDayBuckets(OBSERVATIONS, filters("all"), win);
    expect(buckets).toHaveLength(6);
    const total = buckets.reduce((s, b) => s + b.count, 0);
    expect(total).toBe(9);
    // 00:00–04:00 holds o1(02:00), o2(03:00), o3(01:58), o4(02:00), o6(02:30) = 5
    expect(buckets[0]).toMatchObject({ label: "00:00–04:00", count: 5 });
    expect(buckets[5]).toMatchObject({ label: "20:00–24:00", count: 2 }); // o5 22:00, o7 23:00
  });
});

describe("zones (11) + coverage (camera network)", () => {
  it("aggregates observations/alerts/unique tigers per zone", () => {
    const win = computeWindow(filters("all"), NOW);
    const zones = zoneAnalytics(STATIONS, OBSERVATIONS, ALERTS, filters("all"), win);
    const core = zones.find((z) => z.zone === "Core")!;
    expect(core.observations).toBe(8); // o1-o5, o7, o8, o9 (deer at CAM-1)
    expect(core.tigerObservations).toBe(7);
    expect(core.uniqueTigers).toBe(2);
    expect(core.activeStations).toBe(2);
    expect(core.alerts).toBe(3); // a1, a2 (CAM-1) + a5 (CAM-2)
    const village = zones.find((z) => z.zone === "Village-adjacent")!;
    expect(village.alerts).toBe(1);
    expect(village.observations).toBe(1);
  });

  it("computes camera-network coverage with a configurable recent interval", () => {
    const c = coverageStats(STATIONS, OBSERVATIONS, filters("all"), 7, NOW);
    expect(c.totalStations).toBe(4);
    expect(c.activeStations).toBe(3);
    expect(c.stationsWithRecentTigers).toBe(3); // CAM-1, CAM-2, CAM-V
    expect(c.stationsQuiet).toBe(1); // CAM-OFF
    expect(c.recentDays).toBe(7);
  });
});

describe("heatmap (12)", () => {
  it("builds observed tiger-activity density cells (not population density)", () => {
    const win = computeWindow(filters("all"), NOW);
    const cells = heatmapCells(OBSERVATIONS, filters("all"), win, 0.01);
    expect(cells.length).toBe(4); // o2 rounds into its own (21.72, 79.29) cell
    const total = cells.reduce((s, c) => s + c.count, 0);
    expect(total).toBe(8); // all tiger observations (deer o9 excluded)
    expect(cells[0].count).toBe(4); // densest cell at (21.72, 79.3)
  });
});

describe("alert aggregation (7, 8) + trend (11)", () => {
  it("counts alerts by type and severity", () => {
    const win = computeWindow(filters("all"), NOW);
    const agg = alertAggregation(ALERTS, filters("all"), win);
    expect(agg.total).toBe(5);
    expect(agg.byType.find((t) => t.type === "range_shift")!.count).toBe(1);
    expect(agg.byType.find((t) => t.type === "new_station")!.count).toBe(1);
    expect(agg.bySeverity.find((s) => s.severity === "critical")!.count).toBe(1);
    expect(agg.bySeverity.find((s) => s.severity === "medium")!.count).toBe(2);
  });

  it("builds an alert time series within the shared window", () => {
    const win = computeWindow(filters("7d"), NOW);
    const series = alertTimeSeries(ALERTS, filters("7d"), win, NOW);
    expect(series).toHaveLength(7);
    const total = series.reduce((s, b) => s + b.count, 0);
    expect(total).toBe(4); // a1-a4 in window, a5 excluded
  });
});

describe("monitoring priority (13)", () => {
  it("combines active alerts into a non-probability priority band with reasons", () => {
    const rows = monitoringPriority(TIGERS, ALERTS);
    const t1 = rows.find((r) => r.tigerId === "T-001")!;
    // village alert has no score → falls back to severity (critical → 100)
    expect(t1.score).toBe(100);
    expect(t1.band).toBe("CRITICAL");
    expect(t1.activeAlerts).toBe(3);
    expect(t1.reasons).toContain("village_proximity");
    const t2 = rows.find((r) => r.tigerId === "T-002")!;
    expect(t2.band).toBe("MEDIUM"); // 60
    expect(t2.activeAlerts).toBe(1); // resolved one excluded
  });

  it("maps score bands and keeps NORMAL at zero", () => {
    expect(bandFor(0)).toBe("NORMAL");
    expect(bandFor(29)).toBe("NORMAL");
    expect(bandFor(30)).toBe("LOW");
    expect(bandFor(50)).toBe("MEDIUM");
    expect(bandFor(70)).toBe("HIGH");
    expect(bandFor(85)).toBe("CRITICAL");
  });
});

describe("data quality (14) + AI outcomes (15)", () => {
  it("surfaces deterministic batch throughput plus live review state", () => {
    const win = computeWindow(filters("all"), NOW);
    const dq = dataQuality(OBSERVATIONS, filters("all"), win);
    expect(dq.imagesProcessed).toBe(38_421);
    expect(dq.imagesFiltered).toBe(12_047);
    expect(dq.processingFailures).toBe(1);
    expect(dq.reviewRequired).toBe(1); // o9
    expect(dq.humanReviewed).toBe(8);
  });

  it("exposes AI pipeline outcomes without claiming accuracy", () => {
    const o = aiOutcomes();
    expect(o.yoloCandidates).toBe(4_120);
    expect(o.vitConfirmed).toBe(3_670);
    expect(o.dinoConfident).toBe(3_270);
    expect(o.dinoPossible).toBe(280);
    expect(o.humanCorrections).toBe(0);
  });
});

describe("insights (17)", () => {
  it("generates only data-backed insights, each with evidence", () => {
    const win = computeWindow(filters("all"), NOW);
    const tigers = tigerActivityRanking(TIGERS, OBSERVATIONS, ALERTS, filters("all"), win);
    const stations = stationActivityRanking(STATIONS, OBSERVATIONS, ALERTS, filters("all"), win);
    const zones = zoneAnalytics(STATIONS, OBSERVATIONS, ALERTS, filters("all"), win);
    const priorities = monitoringPriority(TIGERS, ALERTS);
    const insights = generateInsights(tigers, stations, zones, 1, priorities, ALERTS);
    const titles = insights.map((i) => i.title);
    expect(titles.some((t) => t.includes("Most observed tiger: Raj"))).toBe(true);
    expect(titles.some((t) => t.includes("Busiest station"))).toBe(true);
    expect(titles.some((t) => t.includes("Settlement-boundary"))).toBe(true);
    expect(titles.some((t) => t.includes("Highest monitoring priority"))).toBe(true);
    expect(titles.some((t) => t.includes("Human verification pending"))).toBe(true);
    // Evidence is mandatory and non-empty for every insight.
    for (const insight of insights) {
      expect(insight.evidence.length).toBeGreaterThan(0);
    }
    // The most-observed-tiger insight cites its own numbers.
    const most = insights.find((i) => i.title.includes("Most observed tiger"))!;
    expect(most.evidence.some((e) => e.includes("6 observations"))).toBe(true);
    expect(most.evidence.some((e) => e.includes("3 camera stations"))).toBe(true);
  });

  it("counts active high-priority (critical/high) alerts with per-alert evidence", () => {
    const highOnly = [
      alert({ id: "h1", tigerId: "T-001", type: "range_shift", severity: "high", status: "open" }),
      alert({ id: "c1", tigerId: "T-002", type: "village_proximity", severity: "critical", status: "open" }),
      // Resolved — history, not a current signal.
      alert({ id: "r1", tigerId: "T-001", type: "range_shift", severity: "high", status: "resolved" }),
    ];
    const insights = generateInsights([], [], [], 0, [], highOnly);
    const hp = insights.find((i) => i.title.includes("high-priority alerts require review"));
    expect(hp).toBeDefined();
    expect(hp!.title).toBe("2 high-priority alerts require review");
    expect(hp!.detail).toContain("across 2 tigers");
    expect(hp!.evidence).toHaveLength(2);
    expect(hp!.evidence.some((e) => e.startsWith("CRITICAL · village proximity · T-002"))).toBe(true);
    expect(hp!.evidence.some((e) => e.startsWith("HIGH · range shift · T-001"))).toBe(true);
  });

  it("surfaces active prolonged absence from alert history (never death/poaching claims)", () => {
    const absence = alert({ id: "abs1", tigerId: "T-003", type: "prolonged_absence", severity: "medium", status: "open", timestamp: "2026-08-16T08:00:00Z", trigger: { observed: 12, threshold: 14, unit: "days", label: "Days since last capture" } });
    const insights = generateInsights([], [], [], 0, [], [absence]);
    const ai = insights.find((i) => i.title.includes("No recent detections"));
    expect(ai).toBeDefined();
    expect(ai!.title).toContain("T-003");
    expect(ai!.detail).toContain("not been detected within its usual observation interval");
    expect(ai!.evidence.some((e) => e.includes("not necessarily indicate physical absence"))).toBe(true);
    expect(ai!.evidence.some((e) => e.includes("Days since last capture: 12"))).toBe(true);
    // A RESOLVED absence alert is history, not a current signal — no insight.
    const resolved = generateInsights([], [], [], 0, [], [{ ...absence, status: "resolved" }]);
    expect(resolved.find((i) => i.title.includes("No recent detections"))).toBeUndefined();
    expect(resolved[0].title).toBe("No notable signals");
  });

  it("falls back to an honest empty insight (16)", () => {
    const insights = generateInsights([], [], [], 0, [], []);
    expect(insights).toHaveLength(1);
    expect(insights[0].title).toBe("No notable signals");
    expect(insights[0].evidence.length).toBeGreaterThan(0);
  });
});

describe("export (18)", () => {
  it("builds the full intelligence report", () => {
    const report = buildReport(TIGERS, STATIONS, OBSERVATIONS, ALERTS, filters("all"), NOW);
    expect(report.summary.observations).toBe(9);
    expect(report.tigers[0].tigerId).toBe("T-001");
    expect(report.alerts.total).toBe(5);
    expect(report.zones.some((z) => z.zone === "Village-adjacent")).toBe(true);
    expect(report.insights.length).toBeGreaterThan(0);
  });

  it("serializes the tiger ranking to CSV", () => {
    const win = computeWindow(filters("all"), NOW);
    const rows = tigerActivityRanking(TIGERS, OBSERVATIONS, ALERTS, filters("all"), win);
    const csv = tigerRankingCsv(rows);
    expect(csv.split("\n")[0]).toBe("tiger_id,name,observations,stations,last_detected,active_alerts");
    expect(csv).toContain('"T-001","Raj"');
  });
});

describe("filter consistency (9, 10)", () => {
  it("applies the tiger filter to every derived view", () => {
    const win = computeWindow(filters("all"), NOW);
    const filtered = filterObservations(OBSERVATIONS, filters("all", "T-001"), win);
    expect(filtered.every((o) => o.tigerId === "T-001")).toBe(true);
    const zones = zoneAnalytics(STATIONS, OBSERVATIONS, ALERTS, filters("all", "T-002"), win);
    const core = zones.find((z) => z.zone === "Core")!;
    expect(core.uniqueTigers).toBe(1);
  });
});
