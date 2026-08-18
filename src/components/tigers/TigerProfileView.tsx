"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { TigerStripeMark } from "./TigerStripeMark";
import { formatRelative } from "@/lib/utils/time";

export interface ProfileObservation {
  id: string;
  cameraId: string;
  timestamp: string;
  confidence: number;
  species: string;
}

export interface ProfileAlert {
  id: string;
  type: string;
  severity: "critical" | "high" | "medium" | "low";
  timestamp: string;
  description: string;
  status: string;
}

interface TigerProfileViewProps {
  tiger: { id: string; name: string; reserveId: string | null | undefined; sex: string; status: string };
  color: string;
  confidence: number;
  /** \"Sal Ridge Trail (CAM-01) · 16 Aug 04:21\" — or null when unseen. */
  lastSeenLabel: string | null;
  metrics: Array<{ label: string; value: string; warn?: boolean }>;
  movementRows: Array<{ label: string; value: string }>;
  firstSeen: string;
  lastSeen: string;
  centroidLabel: string | null;
  notes: string | null;
  observations: ProfileObservation[];
  alerts: ProfileAlert[];
  /** The movement map — rendered between the header and the tabs. */
  children: ReactNode;
}

type TabKey = "overview" | "images" | "alerts";

/** The analytical method behind the movement figures — collapsed by
 *  default, one tap away. Honest about what each number means. */
function MethodNote() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="text-[11px] font-medium text-ink-faint transition hover:text-ink"
      >
        {open ? "Hide" : "Method"} [Method]
      </button>
      {open ? (
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-[11px] leading-relaxed text-ink-muted">
          <li>
            <span className="font-medium text-ink">Home range</span> — 100% minimum
            convex polygon (MCP) around the confirmed capture locations, area in km².
          </li>
          <li>
            <span className="font-medium text-ink">Activity centroid</span> — the
            mean of capture coordinates (decimal degrees), shown as a distinct marker.
          </li>
          <li>
            <span className="font-medium text-ink">Occupied area</span> — polygon area
            converted to km² via the equirectangular approximation; overlap between two
            individuals&apos; ranges is their polygon intersection, a territorial signal.
          </li>
          <li>
            Recalculated from this individual&apos;s observations on every load — the
            numbers change as new confirmed captures arrive.
          </li>
        </ul>
      ) : null}
    </div>
  );
}

const SEVERITY_DOT: Record<string, string> = {
  critical: "#c95c5c",
  high: "#d9822b",
  medium: "#d9a441",
  low: "#9ca8a0",
};

export function TigerProfileView({
  tiger,
  color,
  confidence,
  lastSeenLabel,
  metrics,
  movementRows,
  firstSeen,
  lastSeen,
  centroidLabel,
  notes,
  observations,
  alerts,
  children,
}: TigerProfileViewProps) {
  const [tab, setTab] = useState<TabKey>("overview");
  const openAlerts = alerts.filter((a) => a.status === "open").length;

  const tabs: Array<{ key: TabKey; label: string; count?: number }> = [
    { key: "overview", label: "Overview" },
    { key: "images", label: "Images", count: observations.length },
    { key: "alerts", label: "Alerts", count: alerts.length },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* Identity header — photo, name, status, four metrics */}
      <div className="flex flex-col gap-4 rounded-xl border border-edge bg-surface p-4 sm:flex-row sm:items-center">
        <div className="flex items-center gap-4">
          <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg">
            <TigerStripeMark tigerId={tiger.id} name={tiger.name} color={color} />
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-faint">
              Tiger {tiger.reserveId ?? tiger.id}
            </p>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
              {tiger.name}
            </h1>
            <p className="mt-0.5 text-xs capitalize text-ink-muted">
              {tiger.sex}
              <span className="mx-1.5 text-ink-faint">·</span>
              <span
                className={`font-medium ${tiger.status === "active" ? "text-accent" : "text-ink-faint"}`}
              >
                {tiger.status === "active" ? "● Active" : tiger.status}
              </span>
            </p>
            <div className="mt-2 flex items-center gap-2">
              <span className="h-1 w-20 overflow-hidden rounded-full bg-forest">
                <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(confidence * 100)}%` }} />
              </span>
              <span className="data text-[11px] text-ink-faint">
                {Math.round(confidence * 100)}% match
              </span>
            </div>
          </div>
        </div>

        <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 sm:pl-4">
          {metrics.map((m) => (
            <div key={m.label}>
              <dt className="text-[9px] uppercase tracking-[0.14em] text-ink-faint">{m.label}</dt>
              <dd className={`data mt-0.5 text-[13px] font-medium ${m.warn ? "text-warn" : "text-ink"}`}>
                {m.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* Movement map — always visible */}
      <div className="h-[380px] overflow-hidden rounded-xl border border-edge">{children}</div>

      {/* Tabs — detail behind progressive disclosure */}
      <div className="flex flex-col gap-3">
        <div className="flex gap-1 rounded-lg border border-edge bg-surface p-1">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`flex-1 rounded-md px-3 py-1.5 text-[13px] transition-colors duration-200 active:scale-95 ${
                tab === t.key
                  ? "bg-accent font-medium text-forest"
                  : "text-ink-muted hover:bg-surface-2 hover:text-ink"
              }`}
            >
              {t.label}
              {t.count !== undefined ? (
                <span className={`data ml-1.5 text-xs ${tab === t.key ? "text-forest/70" : "text-ink-faint"}`}>
                  {t.count}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {tab === "overview" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-edge bg-surface p-4">
              <h3 className="mb-3 text-[13px] font-semibold text-ink">Movement</h3>
              <dl className="flex flex-col divide-y divide-edge/70">
                {movementRows.map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                    <dt className="text-ink-muted">{row.label}</dt>
                    <dd className="data font-medium text-ink">{row.value}</dd>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-3 py-2 text-[13px]">
                  <dt className="text-ink-muted">Activity centroid</dt>
                  <dd className="data font-medium text-ink">{centroidLabel ?? "—"}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2 text-[13px]">
                  <dt className="text-ink-muted">First detected</dt>
                  <dd className="data font-medium text-ink">{firstSeen}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2 text-[13px]">
                  <dt className="text-ink-muted">Last detected</dt>
                  <dd className="data font-medium text-ink">{lastSeen}</dd>
                </div>
              </dl>
              {/* The analytical method — disclosed only on request. */}
              <MethodNote />
            </div>
            {notes ? (
              <div className="rounded-xl border border-edge bg-surface p-4">
                <h3 className="mb-2 text-[13px] font-semibold text-ink">Notes</h3>
                <p className="text-[13px] leading-relaxed text-ink-muted">{notes}</p>
              </div>
            ) : null}
            {openAlerts > 0 ? (
              <div className="rounded-xl border border-warn/30 bg-warn/8 p-4 sm:col-span-2">
                <p className="text-[13px] font-medium text-warn">
                  {openAlerts} active alert{openAlerts === 1 ? "" : "s"} —{" "}
                  <Link href="/alerts" className="underline hover:no-underline">
                    review
                  </Link>
                </p>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === "images" ? (
          <div className="overflow-hidden rounded-xl border border-edge bg-surface">
            <ul className="flex flex-col divide-y divide-edge/70">
              {observations.slice(0, 20).map((o) => (
                <li key={o.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                  <span className="data text-ink-muted">{o.cameraId}</span>
                  <span className="data ml-auto text-[11px] text-ink-faint">
                    {formatRelative(o.timestamp)}
                  </span>
                  <span className="data w-14 text-right text-[11px] text-ink-faint">
                    {Math.round(o.confidence * 100)}%
                  </span>
                  <span className="w-16 text-right text-[11px] capitalize text-ink-faint">
                    {o.species}
                  </span>
                </li>
              ))}
              {observations.length === 0 ? (
                <li className="px-4 py-8 text-center text-sm text-ink-faint">
                  No observations for this individual.
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}

        {tab === "alerts" ? (
          <div className="overflow-hidden rounded-xl border border-edge bg-surface">
            <ul className="flex flex-col divide-y divide-edge/70">
              {alerts.map((a) => (
                <li key={a.id} className="flex gap-3 px-4 py-3">
                  <span
                    className="mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: SEVERITY_DOT[a.severity] }}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-[13px] font-medium capitalize text-ink">
                        {a.type.replaceAll("_", " ")}
                      </span>
                      <span className="data ml-auto text-[11px] text-ink-faint">
                        {formatRelative(a.timestamp)}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">{a.description}</p>
                  </div>
                  <Link
                    href="/alerts"
                    className="shrink-0 self-center text-[11px] font-medium text-accent hover:underline"
                  >
                    View
                  </Link>
                </li>
              ))}
              {alerts.length === 0 ? (
                <li className="px-4 py-8 text-center text-sm text-ink-faint">
                  No alerts for this individual.
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
