import type { Alert, AlertSeverity, AlertStatus } from "@/lib/types";

/** Small severity indicator dot (muted, communicates status only). */
export const SEVERITY_DOT: Record<AlertSeverity, string> = {
  critical: "#c95c5c",
  high: "#d9822b",
  medium: "#d9a441",
  low: "#9ca8a0",
};

export const SEVERITY_STYLES: Record<
  AlertSeverity,
  { badge: string; border: string; label: string }
> = {
  critical: {
    badge: "border border-danger/40 bg-danger/10 text-danger",
    border: "border-l-danger",
    label: "Critical",
  },
  high: {
    badge: "border border-tiger/40 bg-tiger/10 text-tiger",
    border: "border-l-tiger",
    label: "High",
  },
  medium: {
    badge: "border border-warn/40 bg-warn/10 text-warn",
    border: "border-l-warn",
    label: "Medium",
  },
  low: {
    badge: "border border-ink-faint/40 bg-ink-faint/10 text-ink-muted",
    border: "border-l-ink-faint",
    label: "Low",
  },
};

export const TYPE_LABELS: Record<Alert["type"], string> = {
  range_shift: "Range shift",
  new_station: "New station",
  prolonged_absence: "Prolonged absence",
  village_proximity: "Village proximity",
  unusual_movement: "Unusual movement",
  low_confidence_match: "Low-similarity match",
};

export const STATUS_LABELS: Record<AlertStatus, string> = {
  open: "New",
  acknowledged: "Acknowledged",
  under_review: "Under review",
  resolved: "Resolved",
  dismissed: "Dismissed",
};

export const STATUS_ORDER: AlertStatus[] = [
  "open",
  "acknowledged",
  "under_review",
  "resolved",
  "dismissed",
];

export const SEVERITY_ORDER: AlertSeverity[] = [
  "critical",
  "high",
  "medium",
  "low",
];

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export interface AlertFilters {
  status?: AlertStatus | "all";
  severity?: AlertSeverity | "all";
  type?: Alert["type"] | "all";
  tigerId?: string | "all";
  stationId?: string | "all";
  from?: string; // ISO date (inclusive) — alerts at or after this time
}

/** Pure filtering used by the /alerts page (unit-tested). */
export function filterAlerts(alerts: Alert[], filters: AlertFilters): Alert[] {
  return alerts.filter((a) => {
    if (filters.status && filters.status !== "all" && a.status !== filters.status)
      return false;
    if (filters.severity && filters.severity !== "all" && a.severity !== filters.severity)
      return false;
    if (filters.type && filters.type !== "all" && a.type !== filters.type) return false;
    if (filters.tigerId && filters.tigerId !== "all" && a.tigerId !== filters.tigerId)
      return false;
    if (filters.stationId && filters.stationId !== "all" && a.stationId !== filters.stationId)
      return false;
    if (filters.from && a.timestamp < new Date(filters.from).toISOString()) return false;
    return true;
  });
}

/**
 * Default sort: severity (critical → high → medium → low), then newest
 * first within the same severity. Pure and unit-tested.
 */
export function sortAlerts(alerts: Alert[]): Alert[] {
  return [...alerts].sort((a, b) => {
    const sev = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sev !== 0) return sev;
    return b.timestamp.localeCompare(a.timestamp);
  });
}

/** Compact number for trigger display: 6.70 → 6.7, 5.00 → 5. */
export function formatTriggerNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * Human-readable trigger summary for an alert:
 *
 *   "Observed displacement: 6.7 km · prototype threshold: 5 km ·
 *    difference: +1.7 km"
 *
 * Returns null for flag-based detectors (e.g. new_station) that have no
 * numeric comparison. The threshold is explicitly labeled a PROTOTYPE
 * value — never a scientifically validated boundary.
 */
export function formatTrigger(alert: Alert): string | null {
  const t = alert.trigger;
  if (!t) return null;
  const diff = t.observed - t.threshold;
  const diffStr = `${diff >= 0 ? "+" : ""}${formatTriggerNumber(diff)}`;
  return `${t.label}: ${formatTriggerNumber(t.observed)} ${t.unit} · prototype threshold: ${formatTriggerNumber(t.threshold)} ${t.unit} · difference: ${diffStr} ${t.unit}`;
}
