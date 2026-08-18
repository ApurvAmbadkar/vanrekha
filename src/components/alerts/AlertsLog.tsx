"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { runAnomalyDetection, setAlertStatus } from "@/app/actions";
import type {
  Alert,
  AlertStatus,
  AlertType,
  CameraStation,
  Tiger,
} from "@/lib/types";
import {
  SEVERITY_ORDER,
  SEVERITY_STYLES,
  STATUS_LABELS,
  TYPE_LABELS,
  filterAlerts,
  formatTrigger,
  formatTriggerNumber,
  sortAlerts,
} from "@/lib/utils/alert-ui";
import { buildAlertDossier } from "@/lib/utils/alert-dossier";
import { formatDateTime, formatTime } from "@/lib/utils/time";
import { ForestMapLoader } from "@/components/map/ForestMapLoader";
import {
  AlertTriangleIcon,
  CheckIcon,
  SirenIcon,
} from "@/components/ui/icons";
import { stripeMarkDataUrl } from "@/components/tigers/stripe-mark";
import { tigerColor } from "@/lib/utils/tiger-colors";

export interface TigerTrailPoint {
  lat: number;
  lng: number;
  timestamp: string;
  cameraId: string;
}

interface AlertsLogProps {
  alerts: Alert[];
  tigersById: Map<string, Tiger>;
  stationsById: Map<string, CameraStation>;
  stations: CameraStation[];
  trails: Record<string, TigerTrailPoint[]>;
  /**
   * Per-alert survey-freshness: whether the trigger station was newly
   * activated around the capture (computed server-side from the whole
   * observation log). Missing = not computed.
   */
  stationFresh?: Record<string, boolean>;
}

type StatusFilter = "all" | AlertStatus;
type TypeFilter = "all" | AlertType;

export function AlertsLog({
  alerts,
  tigersById,
  stationsById,
  stations,
  trails,
  stationFresh,
}: AlertsLogProps) {
  const router = useRouter();

  // Tigers keep a stable color derived from their position in the roster
  // order — the map keys mirror store.tigers.list() order, so this stays
  // in sync with the roster grid and the Leaflet maps.
  const tigerOrder = useMemo(() => [...tigersById.keys()], [tigersById]);
  const tigerColorIndex = (id: string) => {
    const i = tigerOrder.indexOf(id);
    return i < 0 ? 0 : i;
  };
  const [status, setStatus] = useState<StatusFilter>("all");
  const [severity, setSeverity] = useState<"all" | Alert["severity"]>("all");
  const [type, setType] = useState<TypeFilter>("all");
  const [tigerId, setTigerId] = useState<string>("all");
  const [stationId, setStationId] = useState<string>("all");
  const [from, setFrom] = useState<string>("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [mapAlert, setMapAlert] = useState<Alert | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [runPending, startRun] = useTransition();
  const [runMessage, setRunMessage] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      sortAlerts(
        filterAlerts(alerts, {
          status,
          severity,
          type,
          tigerId,
          stationId,
          from: from || undefined,
        }),
      ),
    [alerts, status, severity, type, tigerId, stationId, from],
  );

  /** Brief highlight-then-settle so the action reads as confirmed. */
  const changeStatus = (id: string, next: AlertStatus) => {
    startTransition(async () => {
      await setAlertStatus(id, next);
      setHighlighted(id);
      window.setTimeout(
        () => setHighlighted((cur) => (cur === id ? null : cur)),
        1200,
      );
      router.refresh();
    });
  };

  /** Small severity glyph inside the badge — color + shape, no emoji. */
  const severityGlyph = (severity: Alert["severity"]) => {
    if (severity === "critical" || severity === "high")
      return <SirenIcon size={11} className="shrink-0" />;
    if (severity === "medium")
      return <AlertTriangleIcon size={11} className="shrink-0" />;
    return <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />;
  };

  const runDetection = () => {
    setRunMessage(null);
    startRun(async () => {
      const res = await runAnomalyDetection();
      setRunMessage(
        res.created > 0
          ? `${res.created} new alert${res.created === 1 ? "" : "s"} detected`
          : "No new alerts — conditions unchanged",
      );
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-edge bg-surface p-1">
          {(
            [
              "all",
              "open",
              "acknowledged",
              "under_review",
              "resolved",
              "dismissed",
            ] as StatusFilter[]
          ).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={`rounded-md px-3 py-1 text-sm capitalize ${
                status === s
                  ? "bg-accent font-medium text-forest"
                  : "text-ink-muted hover:bg-surface-2"
              }`}
            >
              {s === "all" ? "All" : STATUS_LABELS[s].toLowerCase()}
            </button>
          ))}
        </div>

        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value as typeof severity)}
          className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-sm text-ink-muted"
          aria-label="Filter by severity"
        >
          <option value="all">All severities</option>
          {SEVERITY_ORDER.map((s) => (
            <option key={s} value={s}>
              {SEVERITY_STYLES[s].label}
            </option>
          ))}
        </select>

        <select
          value={type}
          onChange={(e) => setType(e.target.value as TypeFilter)}
          className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-sm text-ink-muted"
          aria-label="Filter by anomaly type"
        >
          <option value="all">All types</option>
          {(Object.keys(TYPE_LABELS) as AlertType[]).map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]}
            </option>
          ))}
        </select>

        <select
          value={tigerId}
          onChange={(e) => setTigerId(e.target.value)}
          className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-sm text-ink-muted"
          aria-label="Filter by tiger"
        >
          <option value="all">All tigers</option>
          {[...tigersById.values()].map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.id})
            </option>
          ))}
        </select>

        <select
          value={stationId}
          onChange={(e) => setStationId(e.target.value)}
          className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-sm text-ink-muted"
          aria-label="Filter by camera station"
        >
          <option value="all">All stations</option>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {s.id} · {s.name}
            </option>
          ))}
        </select>

        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-sm text-ink-muted"
          aria-label="Alerts from date"
        />

        <button
          type="button"
          onClick={runDetection}
          disabled={runPending}
          className="ml-auto rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-forest transition-colors hover:bg-accent-dim disabled:cursor-not-allowed disabled:opacity-50"
        >
          {runPending ? "Detecting…" : "Run detection"}
        </button>
      </div>

      {runMessage ? (
        <p className="text-sm text-ink-muted">{runMessage}</p>
      ) : null}

      <p className="text-sm text-ink-faint">
        {filtered.length} of {alerts.length} alerts · sorted by priority, then
        newest
      </p>

      {/* Selected alert on the map */}
      {mapAlert ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <p className="text-sm text-ink-muted">
              Map — {TYPE_LABELS[mapAlert.type]} for{" "}
              {mapAlert.tigerId ?? "system"}
            </p>
            <button
              type="button"
              onClick={() => setMapAlert(null)}
              className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink-muted hover:bg-surface-2"
            >
              Close map
            </button>
          </div>
          <div className="h-[360px] overflow-hidden rounded-xl border border-edge">
            <ForestMapLoader
              stations={stations}
              tigers={
                mapAlert.location &&
                mapAlert.tigerId &&
                tigersById.has(mapAlert.tigerId)
                  ? [
                      {
                        ...tigersById.get(mapAlert.tigerId)!,
                        lastLat: mapAlert.location.latitude,
                        lastLng: mapAlert.location.longitude,
                      },
                    ]
                  : []
              }
              trails={
                mapAlert.tigerId
                  ? { [mapAlert.tigerId]: trails[mapAlert.tigerId] ?? [] }
                  : {}
              }
              alerts={mapAlert.location ? [mapAlert] : []}
            />
          </div>
        </div>
      ) : null}

      {/* Compact alert rows — details behind the View toggle */}
      <ul className="flex flex-col gap-2">
        {filtered.map((alert) => {
          const severityStyle = SEVERITY_STYLES[alert.severity];
          const tiger = alert.tigerId ? tigersById.get(alert.tigerId) : undefined;
          const station = alert.stationId
            ? stationsById.get(alert.stationId)
            : undefined;
          const open = expanded === alert.id;
          const dossier = buildAlertDossier(
            alert,
            stationFresh?.[alert.id],
          );
          const hasComparison =
            dossier.baseline.length > 0 ||
            dossier.current.length > 0 ||
            dossier.change.length > 0;
          const confidencePct = Math.round(dossier.confidence * 100);
          const metric =
            alert.trigger && alert.trigger.observed !== undefined
              ? `${formatTriggerNumber(alert.trigger.observed)} ${alert.trigger.unit}`
              : null;
          return (
            <li
              key={alert.id}
              className={`rounded-lg border border-l-[3px] bg-surface transition-colors duration-500 ${
                severityStyle.border
              } ${highlighted === alert.id ? "bg-accent/5" : ""}`}
            >
              {/* Minimal collapsed row — severity · type · tiger · metric · time */}
              <div
                className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 ${
                  open ? "border-b border-edge/70" : ""
                }`}
              >
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${severityStyle.badge}`}
                >
                  {severityGlyph(alert.severity)}
                  {severityStyle.label}
                </span>
                <span className="text-[13px] font-medium text-ink">
                  {TYPE_LABELS[alert.type]}
                </span>
                {tiger ? (
                  <Link
                    href={`/tigers/${tiger.id}`}
                    className="flex items-center gap-1.5 text-[13px] font-medium text-ink hover:text-tiger"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={stripeMarkDataUrl(tiger.id, tigerColor(tigerColorIndex(tiger.id)), {
                        label: false,
                      })}
                      alt=""
                      className="h-4 w-4 rounded border border-edge"
                    />
                    {tiger.name}
                    <span className="data text-[11px] font-normal text-ink-faint">
                      {tiger.id}
                    </span>
                  </Link>
                ) : (
                  <span className="text-[13px] font-medium text-ink">System</span>
                )}
                {metric ? (
                  <span className="data text-xs font-semibold text-ink">{metric}</span>
                ) : null}
                {station ? (
                  <span className="data text-[11px] text-ink-faint">{station.id}</span>
                ) : null}
                <span className="data ml-auto text-[11px] text-ink-faint">
                  {formatDateTime(alert.timestamp)}
                </span>
                <span className="rounded-full border border-edge bg-forest px-1.5 py-0.5 text-[9px] font-medium text-ink-faint">
                  {STATUS_LABELS[alert.status]}
                </span>
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : alert.id)}
                  className={`inline-flex items-center gap-1 rounded-md border border-edge px-2 py-1 text-[11px] font-medium transition ${
                    open
                      ? "border-accent/50 bg-accent/10 text-accent"
                      : "text-ink-muted hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  {open ? "Close" : "View"}
                  <svg
                    viewBox="0 0 24 24"
                    className={`h-3 w-3 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              </div>

              {/* Expanded evidence — the full "why" */}
              {open ? (
                <div className="flex flex-col gap-3 p-3.5">
                  <p className="text-[13px] leading-relaxed text-ink-muted">
                    {alert.description}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-edge bg-forest px-3 py-2">
                    {alert.trigger ? (
                      <span className="data text-xs text-ink-muted" title={formatTrigger(alert) ?? ""}>
                        <span className="text-ink-faint">Trigger </span>
                        <span className="font-semibold text-ink">
                          {formatTriggerNumber(alert.trigger.observed)} {alert.trigger.unit}
                        </span>{" "}
                        vs threshold{" "}
                        <span className="font-semibold text-ink">
                          {formatTriggerNumber(alert.trigger.threshold)} {alert.trigger.unit}
                        </span>
                      </span>
                    ) : null}
                    {typeof alert.score === "number" ? (
                      <span className="data text-xs text-ink-muted" title="Anomaly / monitoring priority score (0–100) — not a probability of harm">
                        <span className="text-ink-faint">Score </span>
                        <span className="font-semibold text-ink">{alert.score}/100</span>
                      </span>
                    ) : null}
                    <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                      <span className="text-ink-faint">Confidence</span>
                      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2">
                        <span
                          className="block h-full rounded-full bg-accent"
                          style={{ width: `${confidencePct}%` }}
                        />
                      </span>
                      <span className="data font-semibold text-ink">{confidencePct}%</span>
                    </span>
                  </div>

                  {/* Dossier — the full "why" */}
                  {alert.explanation ? (
                <div className="flex flex-col gap-3 rounded-lg border border-edge bg-forest p-3.5">
                  <p className="text-[13px] leading-relaxed text-ink">
                    {dossier.explanation}
                  </p>

                  {/* Baseline / Current run / Change */}
                  {hasComparison ? (
                    <div className="grid gap-2 sm:grid-cols-3">
                      <div className="rounded-lg border border-edge bg-surface p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                          Baseline
                        </p>
                        <ul className="mt-1.5 flex flex-col gap-1">
                          {dossier.baseline.map((line) => (
                            <li key={line} className="text-xs leading-snug text-ink-muted">
                              {line}
                            </li>
                          ))}
                          {dossier.baseline.length === 0 ? (
                            <li className="text-xs text-ink-faint">—</li>
                          ) : null}
                        </ul>
                      </div>
                      <div className="rounded-lg border border-edge bg-surface p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                          Current run
                        </p>
                        <ul className="mt-1.5 flex flex-col gap-1">
                          {dossier.current.map((line) => (
                            <li key={line} className="text-xs leading-snug text-ink-muted">
                              {line}
                            </li>
                          ))}
                          {dossier.current.length === 0 ? (
                            <li className="text-xs text-ink-faint">—</li>
                          ) : null}
                        </ul>
                      </div>
                      <div className="rounded-lg border border-warn/30 bg-warn/8 p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-warn">
                          Change
                        </p>
                        <ul className="mt-1.5 flex flex-col gap-1">
                          {dossier.change.map((line) => (
                            <li key={line} className="text-xs leading-snug text-ink">
                              {line}
                            </li>
                          ))}
                          {dossier.change.length === 0 ? (
                            <li className="text-xs text-ink-faint">—</li>
                          ) : null}
                        </ul>
                      </div>
                    </div>
                  ) : null}

                  {/* Supporting evidence */}
                  {dossier.evidence.length > 0 ? (
                    <div className="flex flex-col gap-1">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                        Supporting evidence
                      </p>
                      <ul className="flex flex-col gap-1">
                        {dossier.evidence.map((e) => (
                          <li
                            key={e}
                            className="flex items-start gap-1.5 text-xs text-ink-muted"
                          >
                            <CheckIcon size={12} className="mt-px shrink-0 text-accent" />
                            <span>{e}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {/* Survey effort */}
                  {dossier.survey ? (
                    <div className="flex flex-col gap-1">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                        Survey effort
                      </p>
                      <p
                        className={`flex items-start gap-1.5 text-xs ${
                          stationFresh?.[alert.id] ? "text-warn" : "text-accent"
                        }`}
                      >
                        <CheckIcon size={12} className="mt-px shrink-0" />
                        <span>{dossier.survey}</span>
                      </p>
                    </div>
                  ) : null}

                  {/* Confidence + status history */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-2.5">
                    <p className="text-xs text-ink-muted">
                      Confidence{" "}
                      <span className="data font-semibold text-ink">
                        {confidencePct}%
                      </span>
                    </p>
                    {alert.history && alert.history.length > 0 ? (
                      <div className="flex flex-col items-end gap-0.5">
                        <span className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
                          Status history
                        </span>
                        {alert.history.map((h, i) => (
                          <span
                            key={`${h.status}-${i}`}
                            className="data text-[11px] text-ink-faint"
                          >
                            {i === 0 ? "Created" : STATUS_LABELS[h.status]} ·{" "}
                            {h.by ?? "system"} · {formatTime(h.at)}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-3">
                <span className="text-xs text-ink-faint">
                  <span className="rounded-full border border-edge bg-forest px-2 py-0.5 font-medium text-ink-muted">
                    {STATUS_LABELS[alert.status]}
                  </span>
                </span>

                <div className="flex flex-wrap items-center gap-1.5">
                  {alert.location ? (
                    <button
                      type="button"
                      onClick={() => setMapAlert(mapAlert?.id === alert.id ? null : alert)}
                      className={`rounded-md border px-2.5 py-1 text-xs ${
                        mapAlert?.id === alert.id
                          ? "border-accent/50 bg-accent/10 text-accent"
                          : "border-edge text-ink-muted hover:bg-surface-2"
                      }`}
                    >
                      View movement
                    </button>
                  ) : null}
                  {tiger ? (
                    <Link
                      href={`/tigers/${tiger.id}`}
                      className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink-muted hover:bg-surface-2"
                    >
                      Open tiger
                    </Link>
                  ) : null}
                  {alert.relatedObservationId ? (
                    <Link
                      href="/review"
                      className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink-muted hover:bg-surface-2"
                    >
                      View observation
                    </Link>
                  ) : null}
                  {alert.status === "open" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => changeStatus(alert.id, "acknowledged")}
                        disabled={isPending}
                        className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink-muted hover:bg-surface-2 disabled:opacity-50"
                      >
                        Acknowledge
                      </button>
                      <button
                        type="button"
                        onClick={() => changeStatus(alert.id, "under_review")}
                        disabled={isPending}
                        className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink-muted hover:bg-surface-2 disabled:opacity-50"
                      >
                        Investigate
                      </button>
                      <button
                        type="button"
                        onClick={() => changeStatus(alert.id, "resolved")}
                        disabled={isPending}
                        className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-forest hover:bg-accent-dim disabled:opacity-50"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => changeStatus(alert.id, "dismissed")}
                        disabled={isPending}
                        className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink-faint hover:bg-surface-2 disabled:opacity-50"
                      >
                        Dismiss
                      </button>
                    </>
                  ) : (
                    <>
                      {alert.status !== "resolved" && alert.status !== "dismissed" ? (
                        <button
                          type="button"
                          onClick={() => changeStatus(alert.id, "resolved")}
                          disabled={isPending}
                          className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-forest hover:bg-accent-dim disabled:opacity-50"
                        >
                          Resolve
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => changeStatus(alert.id, "open")}
                        disabled={isPending}
                        className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink-muted hover:bg-surface-2 disabled:opacity-50"
                      >
                        Reopen
                      </button>
                    </>
                  )}
                </div>
              </div>
              </div>
            ) : null}
            </li>
          );
        })}
        {filtered.length === 0 ? (
          <li className="rounded-xl border border-edge bg-surface px-4 py-8 text-center text-sm text-ink-faint">
            No alerts match the current filters.
          </li>
        ) : null}
      </ul>
    </div>
  );
}
