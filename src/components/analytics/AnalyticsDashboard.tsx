"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { StatCard } from "@/components/dashboard/StatCard";
import { SectionHeader } from "@/components/layout/SectionHeader";
import type { Alert, CameraStation, Observation, Tiger } from "@/lib/types";
import {
  aiOutcomes,
  alertAggregation,
  alertTimeSeries,
  buildReport,
  computeKpis,
  computeWindow,
  coverageStats,
  dataQuality,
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
} from "@/lib/analytics/aggregate";
import { TYPE_LABELS } from "@/lib/utils/alert-ui";
import { CheckIcon } from "@/components/ui/icons";
import { surfaceClass } from "@/components/ui/Surface";
import { formatDateTime } from "@/lib/utils/time";
import { occupancyCsv, regenerateOccupancy } from "@/lib/occupancy/occupancy";
import type { AnalyticsFilters, DateRangeKey } from "@/lib/analytics/types";
import { BarChart, HBarList } from "./charts";
import type { TrailPoint } from "./IntelligenceMap";

// Leaflet needs a browser at module load — same ssr:false pattern as the
// ForestMapLoader, so /analytics stays server-safe.
const IntelligenceMap = dynamic(
  () => import("./IntelligenceMap").then((m) => m.IntelligenceMap),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center rounded-xl border border-edge bg-forest text-sm text-ink-faint">
        Loading map…
      </div>
    ),
  },
);

const RANGES: Array<{ key: DateRangeKey; label: string }> = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
  { key: "all", label: "All time" },
  { key: "custom", label: "Custom" },
];

const ALERT_TYPES: Array<Alert["type"] | "all"> = [
  "all",
  "range_shift",
  "village_proximity",
  "new_station",
  "prolonged_absence",
  "unusual_movement",
];

/** Short segmented labels for the alert-type filter. */
const ALERT_SHORT: Record<Alert["type"], string> = {
  range_shift: "Range",
  village_proximity: "Village",
  new_station: "New station",
  prolonged_absence: "Absence",
  unusual_movement: "Movement",
  low_confidence_match: "Low match",
};

/**
 * Cohesive segmented control — one visual language for the filter row
 * (range / tiger / alert type) instead of several separate selects.
 *
 * Dynamic: a sliding green thumb glides to the active tab (measured via
 * refs, CSS transitions — no layout library). Press feedback via
 * active:scale. All motion is reduced-motion-safe (transitions only).
 */
function Segmented<T extends string>({
  options,
  value,
  onChange,
  format,
  label,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  format: (v: T) => string;
  label: string;
}) {
  const tabRefs = useRef<Partial<Record<T, HTMLButtonElement | null>>>({});
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);

  useEffect(() => {
    const el = tabRefs.current[value];
    const parent = el?.parentElement;
    if (el && parent) {
      setThumb({ left: el.offsetLeft - parent.offsetLeft, width: el.offsetWidth });
    }
  }, [value]);

  return (
    <div
      className="relative flex items-center gap-1 rounded-lg border border-edge bg-forest p-1"
      role="group"
      aria-label={label}
    >
      {thumb ? (
        <span
          aria-hidden
          className="absolute inset-y-1 rounded-md bg-accent transition-all duration-300 ease-out"
          style={{ left: thumb.left, width: thumb.width }}
        />
      ) : null}
      {options.map((o) => (
        <button
          key={o}
          ref={(el) => {
            tabRefs.current[o] = el;
          }}
          type="button"
          onClick={() => onChange(o)}
          aria-pressed={value === o}
          className={`relative z-10 rounded-md px-2.5 py-1 text-xs transition-colors duration-200 active:scale-95 ${
            value === o
              ? "font-medium text-forest"
              : "text-ink-muted hover:text-ink"
          }`}
        >
          {format(o)}
        </button>
      ))}
    </div>
  );
}

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

interface AnalyticsDashboardProps {
  tigers: Tiger[];
  stations: CameraStation[];
  observations: Observation[];
  alerts: Alert[];
  nowISO: string;
}

export function AnalyticsDashboard({
  tigers,
  stations,
  observations,
  alerts,
  nowISO,
}: AnalyticsDashboardProps) {
  const now = useMemo(() => new Date(nowISO), [nowISO]);
  const [range, setRange] = useState<DateRangeKey>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [tigerId, setTigerId] = useState<string>("all");
  const [alertType, setAlertType] = useState<Alert["type"] | "all">("all");
  const [stationSort, setStationSort] = useState<
    "most" | "least" | "alerts" | "stale"
  >("most");

  const filters: AnalyticsFilters = useMemo(
    () => ({
      range,
      fromISO: range === "custom" && customFrom ? new Date(customFrom).toISOString() : null,
      toISO: range === "custom" && customTo ? new Date(customTo).toISOString() : null,
      tigerId,
      alertType,
    }),
    [range, customFrom, customTo, tigerId, alertType],
  );

  const win = useMemo(() => computeWindow(filters, now), [filters, now]);

  const data = useMemo(() => {
    const kpis = computeKpis(tigers, stations, observations, alerts, filters, win);
    const tigerRows = tigerActivityRanking(tigers, observations, alerts, filters, win);
    const stationRows = stationActivityRanking(stations, observations, alerts, filters, win);
    const obsSeries = observationsTimeSeries(observations, filters, win, now);
    const tod = timeOfDayBuckets(observations, filters, win);
    const zones = zoneAnalytics(stations, observations, alerts, filters, win);
    const coverage = coverageStats(stations, observations, filters, 7, now);
    const density = heatmapCells(observations, filters, win);
    const alertAgg = alertAggregation(alerts, filters, win);
    const alertSeries = alertTimeSeries(alerts, filters, win, now);
    const priorities = monitoringPriority(tigers, alerts);
    const quality = dataQuality(observations, filters, win);
    const outcomes = aiOutcomes();
    const insights = generateInsights(tigerRows, stationRows, zones, kpis.reviewRequired, priorities, alerts);
    return {
      kpis, tigerRows, stationRows, obsSeries, tod, zones, coverage,
      density, alertAgg, alertSeries, priorities, quality, outcomes, insights,
    };
  }, [tigers, stations, observations, alerts, filters, win, now]);

  // Filtered views for the map (date window + tiger + alert-type applied).
  const mapAlerts = useMemo(
    () =>
      alerts.filter(
        (a) =>
          a.location &&
          (alertType === "all" || a.type === alertType) &&
          (tigerId === "all" || a.tigerId === tigerId) &&
          inWindow(a.timestamp, win),
      ),
    [alerts, alertType, tigerId, win],
  );
  const mapTigers = useMemo(() => {
    const obs = observations.filter(
      (o) => o.tigerId !== null && o.species === "tiger",
    );
    const trails: Record<string, TrailPoint[]> = {};
    const tigerSet =
      tigerId === "all" ? tigers : tigers.filter((t) => t.id === tigerId);
    const markers = tigerSet
      .map((t) => {
        const mine = obs
          .filter((o) => o.tigerId === t.id && inWindow(o.timestamp, win))
          .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
        if (mine.length === 0) return null; // no activity in window → no marker
        trails[t.id] = mine.map((o) => ({
          lat: o.latitude,
          lng: o.longitude,
          timestamp: o.timestamp,
          cameraId: o.cameraId,
        }));
        const last = mine[mine.length - 1];
        return { ...t, lastLat: last.latitude, lastLng: last.longitude };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);
    return { markers, trails };
  }, [tigers, observations, tigerId, win]);

  const exportJson = () => {
    const report = buildReport(tigers, stations, observations, alerts, filters, now);
    download(
      `pench-intelligence-${nowISO.slice(0, 10)}.json`,
      JSON.stringify(report, null, 2),
      "application/json",
    );
  };
  const exportCsv = () => {
    download(
      `tiger-activity-${nowISO.slice(0, 10)}.csv`,
      tigerRankingCsv(data.tigerRows),
      "text/csv",
    );
  };

  // Home ranges are a CUMULATIVE measure: computed from all observations
  // of the selected tiger(s), independent of the date window. Regenerated
  // on every load from the live observation log.
  const occupancy = useMemo(() => {
    const scopeTigers = tigerId === "all" ? tigers : tigers.filter((t) => t.id === tigerId);
    const scopeObs =
      tigerId === "all"
        ? observations
        : observations.filter((o) => o.tigerId === tigerId);
    return regenerateOccupancy(scopeObs, scopeTigers);
  }, [tigers, observations, tigerId]);
  const exportOccupancy = () => {
    download(
      `occupancy-${nowISO.slice(0, 10)}.csv`,
      occupancyCsv(occupancy),
      "text/csv",
    );
  };

  const stationRowsSorted = useMemo(() => {
    const rows = [...data.stationRows];
    if (stationSort === "most") return rows.sort((a, b) => b.tigerDetections - a.tigerDetections || b.observations - a.observations);
    if (stationSort === "least") return rows.sort((a, b) => a.observations - b.observations);
    if (stationSort === "alerts") return rows.sort((a, b) => b.alertCount - a.alertCount || b.tigerDetections - a.tigerDetections);
    return rows.sort((a, b) => (a.latestDetection ?? "0000").localeCompare(b.latestDetection ?? "0000"));
  }, [data.stationRows, stationSort]);

  return (
    <div className="flex flex-col gap-7">
      {/* Global filters — one segmented language for range / tiger / type */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-edge bg-surface px-4 py-3">
        <Segmented
          label="Date range"
          options={RANGES.map((r) => r.key)}
          value={range}
          onChange={(v) => setRange(v)}
          format={(v) => RANGES.find((r) => r.key === v)?.label ?? v}
        />
        {range === "custom" ? (
          <div className="flex items-center gap-1.5 text-sm">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="rounded-lg border border-edge bg-surface px-2 py-1.5 text-sm text-ink-muted"
              aria-label="Custom range from"
            />
            <span className="text-ink-faint">→</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="rounded-lg border border-edge bg-surface px-2 py-1.5 text-sm text-ink-muted"
              aria-label="Custom range to"
            />
          </div>
        ) : null}

        <Segmented
          label="Filter by tiger"
          options={["all", ...tigers.map((t) => t.id)]}
          value={tigerId}
          onChange={setTigerId}
          format={(v) => (v === "all" ? "All tigers" : v)}
        />

        <Segmented
          label="Map alert filter"
          options={ALERT_TYPES}
          value={alertType}
          onChange={setAlertType}
          format={(v) => (v === "all" ? "All alerts" : ALERT_SHORT[v])}
        />

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={exportJson}
            className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-forest transition-colors hover:bg-accent-dim"
          >
            Export Report
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="rounded-lg border border-edge px-4 py-1.5 text-sm text-ink-muted transition-colors hover:bg-surface-2"
          >
            Tiger CSV
          </button>
          <button
            type="button"
            onClick={exportOccupancy}
            className="rounded-lg border border-edge px-4 py-1.5 text-sm text-ink-muted transition-colors hover:bg-surface-2"
          >
            Occupancy CSV
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Active tigers" value={data.kpis.activeTigers} note="monitored individuals" href="/tigers" />
        <StatCard label="Camera stations" value={data.kpis.cameraStations} note="network total" href="/stations" />
        <StatCard label="Observations" value={data.kpis.observations} note={`${data.kpis.tigerObservations} tiger captures`} />
        <StatCard label="Active alerts" value={data.kpis.activeAlerts} note="require attention" href="/alerts" dot="#d9a441" variant="spotlight" hero />
        <StatCard label="Review required" value={data.kpis.reviewRequired} note="human verification" href="/review" dot="#c95c5c" />
        <StatCard label="AI processed images" value={data.kpis.aiProcessedImages.toLocaleString()} note="simulated batch throughput" href="/batch" dot="#9ca8a0" />
      </div>

      {/* Insights */}
      <section className="flex flex-col gap-3">
        <SectionHeader title="Insights" />
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.insights.map((insight) => (
            <div key={insight.title} className={surfaceClass("resting", "p-4")}>
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Insight</div>
              <h3 className="mt-1 text-sm font-semibold text-ink">{insight.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">{insight.detail}</p>
              <ul className="mt-2 flex flex-col gap-1">
                {insight.evidence.map((e) => (
                  <li key={e} className="flex items-start gap-1.5 text-[11px] leading-snug text-ink-faint">
                    <CheckIcon size={12} className="mt-px shrink-0 text-accent" />
                    <span>{e}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* Rankings */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="flex flex-col gap-3">
          <SectionHeader title="Tiger Activity" subtitle="Ranked by observations in the selected period" />
          <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead>
                <tr className="border-b border-edge text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                  <th className="px-4 py-2.5 font-medium">Tiger</th>
                  <th className="px-3 py-2.5 text-right font-medium">Observations</th>
                  <th className="px-3 py-2.5 text-right font-medium">Stations</th>
                  <th className="px-3 py-2.5 text-right font-medium">Active alerts</th>
                  <th className="px-4 py-2.5 text-right font-medium">Last detected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge/60">
                {data.tigerRows.map((row) => (
                  <tr key={row.tigerId} className="hover:bg-forest">
                    <td className="px-4 py-2.5">
                      <Link href={`/tigers/${row.tigerId}`} className="font-medium text-ink hover:text-accent">
                        {row.name} ({row.tigerId})
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-right text-ink">{row.observations}</td>
                    <td className="px-3 py-2.5 text-right text-ink-muted">{row.stations}</td>
                    <td className="px-3 py-2.5 text-right text-ink-muted">{row.activeAlerts}</td>
                    <td className="px-4 py-2.5 text-right text-xs text-ink-faint">
                      {row.lastDetected ? formatDateTime(row.lastDetected) : "—"}
                    </td>
                  </tr>
                ))}
                {data.tigerRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-sm text-ink-faint">
                      No observations available for the selected period.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <SectionHeader title="Camera Station Activity" subtitle="Busiest stations in the selected period" />
          <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead>
                <tr className="border-b border-edge text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                  <th className="px-4 py-2.5 font-medium">Station</th>
                  <th className="px-3 py-2.5 text-right font-medium">Observations</th>
                  <th className="px-3 py-2.5 text-right font-medium">Tiger detections</th>
                  <th className="px-3 py-2.5 text-right font-medium">Unique tigers</th>
                  <th className="px-4 py-2.5 text-right font-medium">Latest</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge/60">
                {data.stationRows
                  .filter((r) => r.observations > 0)
                  .sort((a, b) => b.tigerDetections - a.tigerDetections)
                  .slice(0, 10)
                  .map((row) => (
                    <tr key={row.stationId} className="hover:bg-forest">
                      <td className="px-4 py-2.5">
                        <span className="font-medium text-ink">{row.stationId}</span>
                        <span className="ml-1.5 text-xs text-ink-faint">{row.name}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-ink">{row.observations}</td>
                      <td className="px-3 py-2.5 text-right text-ink">{row.tigerDetections}</td>
                      <td className="px-3 py-2.5 text-right text-ink-muted">{row.uniqueTigers}</td>
                      <td className="px-4 py-2.5 text-right text-xs text-ink-faint">
                        {row.latestDetection ? formatDateTime(row.latestDetection) : "—"}
                      </td>
                    </tr>
                  ))}
                {data.stationRows.filter((r) => r.observations > 0).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-sm text-ink-faint">
                      No observations available for the selected period.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Time series + time of day */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className={surfaceClass("resting", "flex flex-col gap-3 p-4")}>
          <SectionHeader title="Tiger Observations Over Time" subtitle="Per-day observation counts" />
          <BarChart
            data={data.obsSeries.map((b) => ({ label: b.day, count: b.count }))}
            color="#3d7a48"
            emptyLabel="No observations available for the selected period."
          />
        </section>
        <section className={surfaceClass("resting", "flex flex-col gap-3 p-4")}>
          <SectionHeader title="Tiger Activity by Time" subtitle="Observed camera-trap activity" />
          <HBarList
            items={data.tod.map((b) => ({ label: b.label, value: b.count }))}
            color="#d9a441"
            emptyLabel="No observations available for the selected period."
          />
        </section>
      </div>

      {/* Map + alert intelligence */}
      <div className="grid gap-5 xl:grid-cols-3">
        <section className="flex flex-col gap-3 xl:col-span-2">
          <SectionHeader
            title="Map-Based Intelligence"
            subtitle="Stations, trails, alerts, density and per-tiger home ranges"
          />
          <div className="h-[460px] overflow-hidden rounded-xl border border-edge">
            <IntelligenceMap
              stations={stations}
              tigers={mapTigers.markers}
              trails={mapTigers.trails}
              alerts={mapAlerts}
              density={data.density}
              occupancy={occupancy.tigers}
              overlaps={occupancy.overlaps}
            />
          </div>

          {/* Territorial overlap — itself a management signal. */}
          <div className={surfaceClass("resting", "p-4")}>
            <h3 className="mb-2 text-sm font-medium text-ink">
              Territorial overlaps{" "}
              <span className="ml-1 text-[11px] font-normal text-ink-faint">
                (100% MCP intersection — from all observations)
              </span>
            </h3>
            {occupancy.overlaps.length === 0 ? (
              <p className="text-xs text-ink-faint">
                No home-range overlaps detected — ranges are currently disjoint.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {occupancy.overlaps.map((ov) => (
                  <li
                    key={`${ov.tigerA}-${ov.tigerB}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-edge bg-forest px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-ink">
                      {ov.tigerA} <span className="text-ink-faint">×</span> {ov.tigerB}
                    </span>
                    <span className="text-ink-muted">
                      {ov.areaKm2} km² shared · {Math.round(ov.fractionOfA * 100)}% of {ov.tigerA} ·{" "}
                      {Math.round(ov.fractionOfB * 100)}% of {ov.tigerB}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
        <section className="flex flex-col gap-3">
          <SectionHeader title="Alert Intelligence" subtitle="By type and severity" />
          <div className={surfaceClass("resting", "flex flex-col gap-4 p-4")}>
            <div>
              <h3 className="mb-2 text-sm font-medium text-ink">By type</h3>
              <HBarList
                items={data.alertAgg.byType.map((t) => ({ label: TYPE_LABELS[t.type], value: t.count }))}
                color="#3d7a48"
                emptyLabel="No alerts found for the selected filters."
              />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-medium text-ink">By severity</h3>
              <HBarList
                items={data.alertAgg.bySeverity.map((s) => ({ label: s.severity, value: s.count }))}
                color="#c95c5c"
                emptyLabel="No alerts found for the selected filters."
              />
            </div>
          </div>
          <div className={surfaceClass("resting", "p-4")}>
            <h3 className="mb-2 text-sm font-medium text-ink">Alerts over time</h3>
            <BarChart
              data={data.alertSeries.map((b) => ({ label: b.day, count: b.count }))}
              color="#d9a441"
              height={110}
              emptyLabel="No alerts found for the selected filters."
            />
          </div>
        </section>
      </div>

      {/* Zones + coverage */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="flex flex-col gap-3">
          <SectionHeader title="Zone-Based Analytics" subtitle="Core · Buffer · Village-adjacent" />
          <div className={surfaceClass("resting", "p-4")}>
            <HBarList
              items={data.zones.map((z) => ({
                label: z.zone,
                value: z.tigerObservations,
                note: `${z.alerts} alerts`,
              }))}
              color="#16a34a"
              emptyLabel="No observations available for the selected period."
            />
          </div>
        </section>
        <section className="flex flex-col gap-3">
          <SectionHeader title="Camera Network Coverage" subtitle={`Recent = tiger capture within ${data.coverage.recentDays} days`} />
          <div className="grid grid-cols-2 gap-3">
            <div className={surfaceClass("resting", "px-4 py-3")}>
              <div className="data text-xl font-semibold text-ink">{data.coverage.totalStations}</div>
              <div className="text-[11px] uppercase tracking-[0.14em] text-ink-faint">Total stations</div>
            </div>
            <div className={surfaceClass("resting", "px-4 py-3")}>
              <div className="data text-xl font-semibold text-ink">{data.coverage.activeStations}</div>
              <div className="text-[11px] uppercase tracking-[0.14em] text-ink-faint">Active stations</div>
            </div>
            <div className={surfaceClass("resting", "px-4 py-3")}>
              <div className="data text-xl font-semibold text-ink">{data.coverage.stationsWithRecentTigers}</div>
              <div className="text-[11px] uppercase tracking-[0.14em] text-ink-faint">Recent tiger activity</div>
            </div>
            <div className={surfaceClass("resting", "px-4 py-3")}>
              <div className="data text-xl font-semibold text-ink">{data.coverage.stationsQuiet}</div>
              <div className="text-[11px] uppercase tracking-[0.14em] text-ink-faint">No recent detections</div>
            </div>
          </div>
        </section>
      </div>

      {/* Monitoring priority */}
      <section className="flex flex-col gap-3">
        <SectionHeader title="Monitoring Priority" subtitle="Based on active alerts" />
        <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="border-b border-edge text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                <th className="px-4 py-2.5 font-medium">Tiger</th>
                <th className="px-3 py-2.5 font-medium">Priority</th>
                <th className="px-3 py-2.5 text-right font-medium">Active alerts</th>
                <th className="px-3 py-2.5 font-medium">Latest alert</th>
                <th className="px-4 py-2.5 font-medium">Reasons</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge/60">
              {data.priorities.map((row) => (
                <tr key={row.tigerId} className="hover:bg-forest">
                  <td className="px-4 py-2.5">
                    <Link href={`/tigers/${row.tigerId}`} className="font-medium text-ink hover:text-accent">
                      {row.name} ({row.tigerId})
                    </Link>
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        row.band === "CRITICAL"
                          ? "border border-danger/40 bg-danger/10 text-danger"
                          : row.band === "HIGH"
                            ? "border border-tiger/40 bg-tiger/10 text-tiger"
                            : row.band === "MEDIUM"
                              ? "border border-warn/40 bg-warn/10 text-warn"
                              : row.band === "LOW"
                                ? "border border-ink-faint/40 bg-ink-faint/10 text-ink-muted"
                                : "border border-edge bg-forest text-ink-faint"
                      }`}
                    >
                      {row.band}
                    </span>
                    {row.score > 0 ? (
                      <span className="ml-1.5 text-[11px] text-ink-faint">score {row.score}/100</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink-muted">{row.activeAlerts}</td>
                  <td className="px-3 py-2.5 text-xs text-ink-muted">
                    {row.latestAlertType ? TYPE_LABELS[row.latestAlertType] : "—"}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {row.reasons.length === 0 ? (
                        <span className="text-xs text-ink-faint">Normal monitoring</span>
                      ) : (
                        row.reasons.map((r) => (
                          <span key={r} className="rounded-md border border-edge bg-forest px-1.5 py-0.5 text-[11px] capitalize text-ink-muted">
                            {TYPE_LABELS[r]}
                          </span>
                        ))
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Camera performance */}
      <section className="flex flex-col gap-3">
        <SectionHeader title="Camera Station Performance" subtitle="Which parts of the network produce useful data" />
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["most", "Most active"],
              ["least", "Least active"],
              ["alerts", "Most alerts"],
              ["stale", "Recently inactive"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStationSort(key)}
              className={`rounded-md border px-3 py-1 text-xs ${
                stationSort === key
                  ? "border-accent/50 bg-accent/10 text-accent"
                  : "border-edge text-ink-muted hover:bg-surface-2"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-edge text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                <th className="px-4 py-2.5 font-medium">Station</th>
                <th className="px-3 py-2.5 text-right font-medium">Observations</th>
                <th className="px-3 py-2.5 text-right font-medium">Tiger detections</th>
                <th className="px-3 py-2.5 text-right font-medium">Unique tigers</th>
                <th className="px-3 py-2.5 text-right font-medium">Alerts</th>
                <th className="px-4 py-2.5 text-right font-medium">Last detection</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge/60">
              {stationRowsSorted.map((row) => (
                <tr key={row.stationId} className="hover:bg-forest">
                  <td className="px-4 py-2">
                    <span className="font-medium text-ink">{row.stationId}</span>
                    <span className="ml-1.5 text-xs text-ink-faint">{row.name}</span>
                    <span className="ml-1.5 rounded-md border border-edge bg-forest px-1 py-0.5 text-[10px] text-ink-faint">{row.zone}</span>
                  </td>
                  <td className="px-3 py-2 text-right text-ink">{row.observations}</td>
                  <td className="px-3 py-2 text-right text-ink">{row.tigerDetections}</td>
                  <td className="px-3 py-2 text-right text-ink-muted">{row.uniqueTigers}</td>
                  <td className="px-3 py-2 text-right text-ink-muted">{row.alertCount}</td>
                  <td className="px-4 py-2 text-right text-xs text-ink-faint">
                    {row.latestDetection ? formatDateTime(row.latestDetection) : "never"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Data quality + AI outcomes */}
      <div className="grid gap-5 lg:grid-cols-3">
        <section className={surfaceClass("resting", "flex flex-col gap-3 p-4")}>
          <SectionHeader title="Data Quality" subtitle="Batch throughput + live review state" />
          <div className="grid grid-cols-2 gap-3">
            {[
              ["Images processed", data.quality.imagesProcessed.toLocaleString()],
              ["Quality filtered", data.quality.imagesFiltered.toLocaleString()],
              ["Processing failures", String(data.quality.processingFailures)],
              ["Review required", String(data.quality.reviewRequired)],
              ["Unknown individuals", String(data.quality.unknownIndividuals)],
              ["Human-reviewed", String(data.quality.humanReviewed)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-edge bg-forest px-3 py-2">
                <div className="text-lg font-semibold text-ink">{value}</div>
                <div className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">{label}</div>
              </div>
            ))}
          </div>
        </section>
        <section className={surfaceClass("resting", "flex flex-col gap-3 p-4")}>
          <SectionHeader title="AI Pipeline Statistics" subtitle="Processing outcomes" />
          <div className="grid grid-cols-2 gap-3">
            {[
              ["YOLO detections", data.outcomes.yoloCandidates],
              ["ViT confirmations", data.outcomes.vitConfirmed],
              ["DINOv2 confident", data.outcomes.dinoConfident],
              ["DINOv2 possible", data.outcomes.dinoPossible],
              ["Unknown individuals", data.outcomes.unknownIndividuals],
              ["Human corrections", data.outcomes.humanCorrections],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-edge bg-forest px-3 py-2">
                <div className="text-lg font-semibold text-ink">{value.toLocaleString()}</div>
                <div className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">{label}</div>
              </div>
            ))}
          </div>
        </section>
        <section className={surfaceClass("resting", "flex flex-col gap-3 p-4")}>
          <SectionHeader title="Human vs AI Outcomes" />
          <div className="grid grid-cols-2 gap-3">
            {[
              ["AI confident", data.outcomes.dinoConfident],
              ["Review required", data.quality.reviewRequired],
              ["AI corrections", data.outcomes.humanCorrections],
              ["Unknown cases", data.outcomes.unknownIndividuals],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-edge bg-forest px-3 py-2">
                <div className="text-lg font-semibold text-ink">{value.toLocaleString()}</div>
                <div className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">{label}</div>
              </div>
            ))}
          </div>
        </section>
      </div>

    </div>
  );
}


