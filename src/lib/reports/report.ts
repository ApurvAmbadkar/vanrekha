/**
 * Forest-department report builder — pure, server-safe.
 *
 * Turns the current observation/alert/occupancy data into a staff-usable
 * document: a structured report (sections of label/value rows + evidence
 * bullets), a plain-text serialization (opens anywhere, prints, faxes),
 * per-tiger occupancy CSV, an alert register CSV, and GeoJSON for GIS
 * tooling. Everything derives from the data at call time.
 *
 * "Movement deviations" are computed honestly from geometry: a tiger's
 * captures in the report period are compared against its own history
 * BEFORE the period (centroid displacement + stations never used before),
 * so "moved to a new area" means something real, not a static number.
 */
import type { IntakeReport } from "@/lib/pipeline/real/intake-hygiene";
import {
  activityCentroid,
  convexHull,
  distanceKm,
  estimateHomeRangeKm2,
  polygonAreaKm2,
} from "@/lib/utils/geo";
import type { Alert, CameraStation, Observation, Tiger } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

export interface ReportOptions {
  /** Days of history to cover; 0 = all time. */
  periodDays: number;
  /** Tiger id, or "all". */
  tigerId: string;
  include: {
    occupancy: boolean;
    movements: boolean;
    alerts: boolean;
    cameras: boolean;
    quality: boolean;
  };
}

export const DEFAULT_REPORT_OPTIONS: ReportOptions = {
  periodDays: 30,
  tigerId: "all",
  include: {
    occupancy: true,
    movements: true,
    alerts: true,
    cameras: true,
    quality: true,
  },
};

/* ------------------------------------------------------------------ */
/* Report shapes                                                       */
/* ------------------------------------------------------------------ */

export interface ReportRow {
  label: string;
  value: string;
}

export interface ReportSection {
  id: string;
  title: string;
  rows: ReportRow[];
  /** Freeform evidence / detail bullets. */
  lines: string[];
}

export interface ForestReport {
  meta: {
    periodLabel: string;
    scopeLabel: string;
    generatedAt: string;
    source: string;
  };
  sections: ReportSection[];
}

/** One tiger's geometry-based deviation between the period and its history. */
export interface MovementDeviation {
  tigerId: string;
  name: string;
  periodCaptures: number;
  prePeriodCaptures: number;
  /** Period centroid vs pre-period centroid, km (null when either side lacks captures). */
  centroidShiftKm: number | null;
  /** Stations used in the period but never before it. */
  newStations: string[];
  /** All-time mode: max capture distance from the activity centroid, km. */
  activityRadiusKm: number | null;
}

export interface ReportDeps {
  tigers: Tiger[];
  /** Observations in scope (period + tiger filtered). */
  observations: Observation[];
  /** Observations in the period only (all tigers) — overlap partners. */
  periodObservations: Observation[];
  /** Observations BEFORE the report period (movement baseline). */
  prePeriodObservations: Observation[];
  alerts: Alert[];
  stations: CameraStation[];
  intakeReport: IntakeReport;
}

/* ------------------------------------------------------------------ */
/* Movement deviations (geometry, honest)                              */
/* ------------------------------------------------------------------ */

export function computeMovementDeviations(
  tigers: Tiger[],
  observations: Observation[],
  prePeriodObservations: Observation[],
): MovementDeviation[] {
  const out: MovementDeviation[] = [];
  for (const tiger of tigers) {
    const period = observations.filter((o) => o.tigerId === tiger.id && o.species === "tiger");
    if (period.length === 0) continue;
    const pre = prePeriodObservations.filter(
      (o) => o.tigerId === tiger.id && o.species === "tiger",
    );
    const periodPts = period.map((o) => ({ lat: o.latitude, lng: o.longitude }));
    const prePts = pre.map((o) => ({ lat: o.latitude, lng: o.longitude }));

    const periodCentroid = activityCentroid(periodPts);
    const preCentroid = activityCentroid(prePts);
    const centroidShiftKm =
      periodCentroid && preCentroid ? distanceKm(periodCentroid, preCentroid) : null;

    const preStations = new Set(pre.map((o) => o.cameraId));
    const newStations = [
      ...new Set(period.map((o) => o.cameraId).filter((c) => !preStations.has(c))),
    ].sort();

    const activityRadiusKm =
      periodCentroid && periodPts.length > 1
        ? Math.max(...periodPts.map((p) => distanceKm(p, periodCentroid)))
        : null;

    out.push({
      tigerId: tiger.id,
      name: tiger.name,
      periodCaptures: period.length,
      prePeriodCaptures: pre.length,
      centroidShiftKm,
      newStations,
      activityRadiusKm,
    });
  }
  return out.sort((a, b) => (b.centroidShiftKm ?? 0) - (a.centroidShiftKm ?? 0));
}

/* ------------------------------------------------------------------ */
/* Section builders                                                    */
/* ------------------------------------------------------------------ */

const ALERT_TYPE_LABEL: Record<Alert["type"], string> = {
  range_shift: "Range shift",
  new_station: "New station",
  prolonged_absence: "Prolonged absence",
  village_proximity: "Village proximity",
  unusual_movement: "Unusual movement",
  low_confidence_match: "Low-confidence match",
};

export function periodLabel(periodDays: number): string {
  if (periodDays <= 0) return "All time";
  const from = new Date(Date.now() - periodDays * 86_400_000);
  const to = new Date();
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  return `${fmt(from)} – ${fmt(to)}`;
}

export function scopeLabel(tigerId: string, tigers: Tiger[]): string {
  if (tigerId === "all") return "All individuals";
  const t = tigers.find((x) => x.id === tigerId);
  return t ? `${t.name} (${t.id})` : tigerId;
}

export function buildForestReport(deps: ReportDeps, options: ReportOptions): ForestReport {
  const { tigers, observations, alerts, stations, intakeReport } = deps;
  const sections: ReportSection[] = [];
  const scopedTigers = options.tigerId === "all" ? tigers : tigers.filter((t) => t.id === options.tigerId);

  const tigerNames = new Map(tigers.map((t) => [t.id, t.name]));
  const stationNames = new Map(stations.map((s) => [s.id, s.name]));
  const openAlerts = alerts.filter((a) => a.status !== "resolved" && a.status !== "dismissed");
  const openInScope = openAlerts.filter(
    (a) => options.tigerId === "all" || a.tigerId === options.tigerId,
  );
  const distinctTigers = new Set(observations.map((o) => o.tigerId).filter(Boolean));
  const distinctStations = new Set(observations.map((o) => o.cameraId));

  /* ---- Summary ---- */
  sections.push({
    id: "summary",
    title: "Summary",
    rows: [
      { label: "Reporting period", value: periodLabel(options.periodDays) },
      { label: "Scope", value: scopeLabel(options.tigerId, tigers) },
      { label: "Observations in scope", value: observations.length.toLocaleString() },
      { label: "Individuals detected", value: distinctTigers.size.toLocaleString() },
      { label: "Camera stations used", value: distinctStations.size.toLocaleString() },
      { label: "Open alerts", value: openInScope.length.toLocaleString() },
    ],
    lines: [
      `Source: ${observations.length.toLocaleString()} camera-trap observations, ${distinctStations.size} stations, ${distinctTigers.size} individuals.`,
    ],
  });

  /* ---- Occupancy ---- */
  if (options.include.occupancy) {
    const rows: ReportRow[] = [];
    const lines: string[] = [];
    for (const t of scopedTigers) {
      const mine = observations.filter((o) => o.tigerId === t.id && o.species === "tiger");
      if (mine.length === 0) continue;
      const stationsUsed = new Set(mine.map((o) => o.cameraId));
      const captures = [
        ...new Map(mine.map((o) => [`${o.latitude},${o.longitude}`, true])).keys(),
      ];
      // Home-range estimate from the capture geometry.
      const area = estimateHomeRangeKm2(
        captures.map((c) => {
          const [lat, lng] = c.split(",").map(Number);
          return { lat, lng };
        }),
      );
      rows.push({
        label: `${t.name} (${t.id})`,
        value:
          `${mine.length} captures · ${stationsUsed.size} stations · ` +
          `${area === null ? "—" : `${area.toFixed(1)} km²`}`,
      });
    }
    // Pairwise range overlap — the territorial management signal. For a
    // single-individual scope, overlap is computed against ALL other
    // tigers: one tiger's report still needs to show whose range it shares.
    const overlapPairs = computeOverlapPairs(
      observations,
      deps.periodObservations,
      scopedTigers,
      tigers,
    );
    for (const pair of overlapPairs) {
      lines.push(
        `${pair.aName} × ${pair.bName} — home ranges overlap ${pair.areaKm2.toFixed(1)} km²` +
          ` (${(pair.fractionOfA * 100).toFixed(0)}% / ${(pair.fractionOfB * 100).toFixed(0)}%)`,
      );
    }
    sections.push({
      id: "occupancy",
      title: "Occupancy summary",
      rows,
      lines:
        lines.length > 0
          ? ["Territorial overlap:", ...lines]
          : ["No territorial overlap detected among the individuals in scope."],
    });
  }

  /* ---- Movement deviations ---- */
  if (options.include.movements) {
    const devs = computeMovementDeviations(scopedTigers, observations, deps.prePeriodObservations);
    const rows: ReportRow[] = [];
    const lines: string[] = [];
    for (const d of devs) {
      if (options.periodDays > 0) {
        rows.push({
          label: `${d.name} (${d.tigerId})`,
          value:
            d.centroidShiftKm === null
              ? "—"
              : `activity centroid moved ${d.centroidShiftKm.toFixed(1)} km`,
        });
        if (d.newStations.length > 0) {
          lines.push(
            `${d.name}: first capture${d.newStations.length > 1 ? "s" : ""} at ` +
              `${d.newStations.map((s) => stationNames.get(s) ?? s).join(", ")} — ` +
              `station${d.newStations.length > 1 ? "s" : ""} never used before this period.`,
          );
        }
        if (d.periodCaptures >= 3 && d.centroidShiftKm !== null && d.centroidShiftKm >= 2.5) {
          lines.push(
            `${d.name}: ${d.periodCaptures} captures this period shift the activity centroid ` +
              `${d.centroidShiftKm.toFixed(1)} km — verify against survey effort before acting.`,
          );
        }
      } else if (d.activityRadiusKm !== null) {
        rows.push({
          label: `${d.name} (${d.tigerId})`,
          value: `activity radius ${d.activityRadiusKm.toFixed(1)} km around centroid`,
        });
      }
    }
    sections.push({
      id: "movements",
      title: "Movement deviations",
      rows,
      lines:
        lines.length > 0
          ? lines
          : options.periodDays > 0
            ? ["No station was used for the first time and no centroid shift exceeded 2.5 km."]
            : ["All-time activity — no period baseline comparison."],
    });
  }

  /* ---- Alerts ---- */
  if (options.include.alerts) {
    const rows: ReportRow[] = [];
    const lines: string[] = [];
    const scopedAlerts = openInScope.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    for (const a of scopedAlerts) {
      const tiger = a.tigerId ? tigerNames.get(a.tigerId) : null;
      rows.push({
        label:
          `${ALERT_TYPE_LABEL[a.type]}${tiger ? ` · ${tiger}` : ""}`.toUpperCase(),
        value:
          `${a.status.replace("_", " ")} · ${(a.confidence * 100).toFixed(0)}% confidence`,
      });
      lines.push(a.description);
    }
    if (rows.length === 0) {
      lines.push("No open alerts in scope.");
    }
    sections.push({ id: "alerts", title: "Alerts register", rows, lines });
  }

  /* ---- Camera statistics ---- */
  if (options.include.cameras) {
    const perStation = new Map<string, { captures: number; tigers: Set<string>; last: string }>();
    for (const o of observations) {
      const entry = perStation.get(o.cameraId) ?? {
        captures: 0,
        tigers: new Set<string>(),
        last: o.timestamp,
      };
      entry.captures += 1;
      if (o.tigerId) entry.tigers.add(o.tigerId);
      if (o.timestamp > entry.last) entry.last = o.timestamp;
      perStation.set(o.cameraId, entry);
    }
    const rows = [...perStation.entries()]
      .sort((a, b) => b[1].captures - a[1].captures)
      .map(([id, e]) => {
        const station = stations.find((s) => s.id === id);
        const zone = station?.zone ? ` · ${station.zone}` : "";
        return {
          label: `${stationNames.get(id) ?? id}${zone}`,
          value: `${e.captures} captures · ${e.tigers.size} individuals`,
        };
      });
    sections.push({
      id: "cameras",
      title: "Camera statistics",
      rows,
      lines: [`${rows.length} stations recorded captures in scope.`],
    });
  }

  /* ---- Data quality ---- */
  if (options.include.quality) {
    sections.push({
      id: "quality",
      title: "Data quality",
      rows: [
        { label: "Files scanned", value: intakeReport.filesScanned.toLocaleString() },
        { label: "Inconsistent naming", value: intakeReport.counts.naming.toLocaleString() },
        { label: "Timestamp anomalies", value: intakeReport.counts.clock_reset.toLocaleString() },
        { label: "Clock drift", value: intakeReport.counts.clock_drift.toLocaleString() },
        { label: "Mixed SD cards", value: intakeReport.counts.sd_mixup.toLocaleString() },
      ],
      lines: intakeReport.flags
        .slice(0, 5)
        .map((f) => `${f.subject} — ${f.message}`),
    });
  }

  return {
    meta: {
      periodLabel: periodLabel(options.periodDays),
      scopeLabel: scopeLabel(options.tigerId, tigers),
      generatedAt: new Date().toISOString(),
      source: "camera-trap observations · Pench demo dataset",
    },
    sections,
  };
}

/* ------------------------------------------------------------------ */
/* Serializers                                                         */
/* ------------------------------------------------------------------ */

/** Plain-text document — the staff-usable export (prints anywhere). */
export function reportToText(report: ForestReport): string {
  const bar = "=".repeat(72);
  const rule = "-".repeat(72);
  const lines: string[] = [];
  lines.push(bar);
  lines.push("PENCH TIGER RESERVE — MONITORING INTELLIGENCE REPORT");
  lines.push(bar);
  lines.push(`Period:    ${report.meta.periodLabel}`);
  lines.push(`Scope:     ${report.meta.scopeLabel}`);
  lines.push(`Generated: ${report.meta.generatedAt} (UTC)`);
  lines.push(`Source:    ${report.meta.source}`);
  lines.push("");
  report.sections.forEach((section, i) => {
    lines.push(rule);
    lines.push(`${i + 1}. ${section.title.toUpperCase()}`);
    lines.push(rule);
    const width = Math.min(46, Math.max(...section.rows.map((r) => r.label.length), 0));
    for (const r of section.rows) {
      lines.push(`  ${r.label.padEnd(width)}  ${r.value}`);
    }
    for (const l of section.lines) {
      lines.push(`  • ${l}`);
    }
    lines.push("");
  });
  lines.push(bar);
  lines.push("Generated by Vanrekha (Pench Tiger Intelligence) — local processing, no internet required.");
  lines.push(bar);
  return lines.join("\n");
}

/** Alert register CSV — opens in any spreadsheet for the field office. */
export function alertsCsv(alerts: Alert[]): string {
  const header = [
    "alert_id",
    "type",
    "severity",
    "tiger_id",
    "station_id",
    "timestamp",
    "status",
    "confidence",
    "description",
  ];
  const rows = alerts.map((a) => [
    a.id,
    a.type,
    a.severity,
    a.tigerId ?? "",
    a.stationId ?? "",
    a.timestamp,
    a.status,
    a.confidence.toFixed(2),
    a.description,
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
}

/** Movement-deviation CSV — the per-individual change register. */
export function movementsCsv(devs: MovementDeviation[]): string {
  const header = [
    "tiger_id",
    "name",
    "period_captures",
    "pre_period_captures",
    "centroid_shift_km",
    "new_stations",
    "activity_radius_km",
  ];
  const rows = devs.map((d) => [
    d.tigerId,
    d.name,
    String(d.periodCaptures),
    String(d.prePeriodCaptures),
    d.centroidShiftKm === null ? "" : d.centroidShiftKm.toFixed(2),
    d.newStations.join("; "),
    d.activityRadiusKm === null ? "" : d.activityRadiusKm.toFixed(2),
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function csvCell(v: string): string {
  return /[\",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

/**
 * Overlap pairs: among all scoped tigers, or between a single scoped
 * tiger and the full catalogue (a one-tiger report still shows whose
 * range it shares). Hulls are built from the in-scope observations.
 */
function computeOverlapPairs(
  observations: Observation[],
  periodObservations: Observation[],
  scopedTigers: Tiger[],
  allTigers: Tiger[],
): { aName: string; bName: string; areaKm2: number; fractionOfA: number; fractionOfB: number }[] {
  interface Hull {
    tigerId: string;
    name: string;
    areaKm2: number;
    hull: { lat: number; lng: number }[];
  }
  const build = (t: Tiger, source: Observation[]): Hull | null => {
    const pts = source
      .filter((o) => o.tigerId === t.id && o.species === "tiger")
      .map((o) => ({ lat: o.latitude, lng: o.longitude }));
    const hull = convexHull(pts);
    if (hull.length < 3) return null;
    return { tigerId: t.id, name: t.name, areaKm2: polygonAreaKm2(hull), hull };
  };

  const partnerSet =
    scopedTigers.length === 1
      ? allTigers.filter((t) => t.id !== scopedTigers[0].id)
      : scopedTigers;
  // Scoped tigers build from their own in-scope captures; partners build
  // from the SAME period across all tigers, so one-tiger reports still
  // show whose range is shared.
  const hulls = scopedTigers
    .map((t) => build(t, observations))
    .filter((h): h is NonNullable<typeof h> => h !== null);
  const partnerHulls = partnerSet
    .map((t) => build(t, periodObservations))
    .filter((h): h is NonNullable<typeof h> => h !== null);

  const pairs: { aName: string; bName: string; areaKm2: number; fractionOfA: number; fractionOfB: number }[] = [];
  for (const a of hulls) {
    for (const b of partnerHulls) {
      if (a.tigerId === b.tigerId) continue;
      const polygon = intersectHulls(a.hull, b.hull);
      if (polygon.length < 3) continue;
      const area = polygonAreaKm2(polygon);
      if (area < 0.01) continue;
      pairs.push({
        aName: a.name,
        bName: b.name,
        areaKm2: area,
        fractionOfA: area / a.areaKm2,
        fractionOfB: area / b.areaKm2,
      });
    }
  }
  return pairs.sort((x, y) => y.areaKm2 - x.areaKm2);
}

/** Sutherland–Hodgman intersection of two convex polygons (CCW). */
function intersectHulls(
  a: { lat: number; lng: number }[],
  b: { lat: number; lng: number }[],
): { lat: number; lng: number }[] {
  let subject = a;
  for (let e = 0; e < b.length; e++) {
    const edgeA = b[e];
    const edgeB = b[(e + 1) % b.length];
    const input = subject;
    subject = [];
    for (let i = 0; i < input.length; i++) {
      const p = input[i];
      const q = input[(i + 1) % input.length];
      const pIn = inside(edgeA, edgeB, p);
      const qIn = inside(edgeA, edgeB, q);
      if (pIn && qIn) subject.push(q);
      else if (pIn && !qIn) {
        subject.push(cross(edgeA, edgeB, p, q));
      } else if (!pIn && qIn) {
        subject.push(cross(edgeA, edgeB, p, q));
        subject.push(q);
      }
    }
    if (subject.length < 3) return [];
  }
  return subject;
}

function inside(a: { lat: number; lng: number }, b: { lat: number; lng: number }, p: { lat: number; lng: number }): boolean {
  return (b.lat - a.lat) * (p.lng - a.lng) - (b.lng - a.lng) * (p.lat - a.lat) >= 0;
}

function cross(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
  p: { lat: number; lng: number },
  q: { lat: number; lng: number },
): { lat: number; lng: number } {
  const d1x = b.lat - a.lat;
  const d1y = b.lng - a.lng;
  const d2x = q.lat - p.lat;
  const d2y = q.lng - p.lng;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-12) return q;
  const t = ((p.lat - a.lat) * d2y - (p.lng - a.lng) * d2x) / denom;
  return { lat: a.lat + t * d1x, lng: a.lng + t * d1y };
}

