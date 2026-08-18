"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ForestMapLoader } from "@/components/map/ForestMapLoader";
import { TigerStripeMark } from "@/components/tigers/TigerStripeMark";
import { XIcon } from "@/components/ui/icons";
import { SEVERITY_DOT } from "@/lib/utils/alert-ui";
import { formatRelative } from "@/lib/utils/time";
import { tigerColor } from "@/lib/utils/tiger-colors";
import { reserveIdOf } from "@/lib/utils/tiger-ids";
import type { Alert, CameraStation, Tiger } from "@/lib/types";
import type { RangeOverlap, TigerOccupancy } from "@/lib/occupancy/occupancy";

export interface OverviewTiger extends Tiger {
  lastLat: number;
  lastLng: number;
  /** Last station label for the side panel, e.g. "CAM-01 · 4h ago". */
  lastSeenLabel: string;
  homeRange: number | null;
  stations: number;
  openAlerts: number;
  observations: number;
  colorIndex: number;
}

interface OverviewConsoleProps {
  stations: CameraStation[];
  tigers: OverviewTiger[];
  /** Total observations in the store (the "Images" KPI). */
  imagesTotal: number;
  trails: Record<string, Array<{ lat: number; lng: number; timestamp: string; cameraId: string }>>;
  openAlerts: Alert[];
  occupancy: TigerOccupancy[];
  overlaps: RangeOverlap[];
}

const TYPE_SHORT: Record<string, string> = {
  range_shift: "Range shift",
  new_station: "New station",
  buffer_movement: "Buffer move",
  village_proximity: "Village edge",
  prolonged_absence: "Absence",
  survey_effort: "Survey note",
};

export function OverviewConsole({
  stations,
  tigers,
  imagesTotal,
  trails,
  openAlerts,
  occupancy,
  overlaps,
}: OverviewConsoleProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = useMemo(
    () => tigers.find((t) => t.id === selectedId) ?? null,
    [tigers, selectedId],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* The reserve map dominates the viewport */}
      <div className="relative overflow-hidden rounded-xl border border-edge">
        <div className="h-[calc(100dvh-220px)] min-h-[440px]">
          <ForestMapLoader
            stations={stations}
            tigers={tigers.map((t) => ({
              ...t,
              lastLat: t.lastLat,
              lastLng: t.lastLng,
            }))}
            trails={trails}
            alerts={openAlerts}
            occupancy={occupancy}
            overlaps={overlaps}
            onTigerSelect={setSelectedId}
          />
        </div>

        {/* Floating alert summary — compact, top-left */}
        {openAlerts.length > 0 ? (
          <div className="absolute left-3 top-3 z-[1000] w-72 overflow-hidden rounded-lg border border-edge bg-surface/95 shadow-xl backdrop-blur">
            <div className="flex items-center justify-between border-b border-edge px-3 py-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                Active alerts
              </span>
              <span className="data text-xs font-semibold text-ink">{openAlerts.length}</span>
            </div>
            <ul className="flex flex-col">
              {openAlerts.slice(0, 3).map((alert) => (
                <li key={alert.id} className="border-b border-edge/60 last:border-0">
                  <Link
                    href="/alerts"
                    className="flex items-center gap-2.5 px-3 py-2 transition-colors hover:bg-surface-2"
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ background: SEVERITY_DOT[alert.severity] }}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-xs text-ink">
                      {TYPE_SHORT[alert.type] ?? alert.type.replaceAll("_", " ")}
                      {alert.tigerId ? (
                        <span className="text-ink-faint"> · {alert.tigerId}</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-[10px] text-ink-faint">
                      {formatRelative(alert.timestamp)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <Link
              href="/alerts"
              className="block border-t border-edge px-3 py-1.5 text-center text-[11px] font-medium text-accent hover:bg-accent/5"
            >
              View all alerts →
            </Link>
          </div>
        ) : null}

        {/* Tiger side panel — appears on marker click */}
        {selected ? (
          <div className="absolute bottom-3 right-3 top-3 z-[1000] flex w-72 flex-col overflow-hidden rounded-lg border border-edge bg-surface/95 shadow-xl backdrop-blur">
            <div className="relative h-28 shrink-0">
              <TigerStripeMark tigerId={selected.id} name={selected.name} color={tigerColor(selected.colorIndex)} />
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close tiger panel"
                className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border border-edge bg-forest/80 text-ink-muted transition hover:text-ink"
              >
                <XIcon size={12} />
              </button>
            </div>
            <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-faint">
                  Tiger {reserveIdOf(selected.id) ?? selected.id}
                </p>
                <h2 className="font-display text-lg font-semibold text-ink">{selected.name}</h2>
                <p className="mt-0.5 text-[11px] capitalize text-ink-muted">
                  {selected.sex} · {selected.status}
                </p>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                <div>
                  <dt className="text-[9px] uppercase tracking-[0.14em] text-ink-faint">Last seen</dt>
                  <dd className="data mt-0.5 text-xs font-medium text-ink">
                    {selected.lastSeenLabel}
                  </dd>
                </div>
                <div>
                  <dt className="text-[9px] uppercase tracking-[0.14em] text-ink-faint">Home range</dt>
                  <dd className="data mt-0.5 text-xs font-medium text-ink">
                    {selected.homeRange !== null ? `${selected.homeRange} km²` : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[9px] uppercase tracking-[0.14em] text-ink-faint">Stations</dt>
                  <dd className="data mt-0.5 text-xs font-medium text-ink">{selected.stations}</dd>
                </div>
                <div>
                  <dt className="text-[9px] uppercase tracking-[0.14em] text-ink-faint">Alerts</dt>
                  <dd
                    className={`data mt-0.5 text-xs font-medium ${
                      selected.openAlerts > 0 ? "text-warn" : "text-ink"
                    }`}
                  >
                    {selected.openAlerts}
                  </dd>
                </div>
              </dl>
              <Link
                href={`/tigers/${selected.id}`}
                className="mt-auto rounded-lg bg-accent px-3 py-2 text-center text-xs font-semibold text-forest transition hover:bg-accent-dim"
              >
                View profile
              </Link>
            </div>
          </div>
        ) : null}
      </div>

      {/* Compact KPI strip — four numbers, nothing else */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-edge bg-edge sm:grid-cols-4">
        {[
          { label: "Tigers", value: tigers.length, note: `${tigers.filter((t) => t.status === "active").length} active`, href: "/tigers" },
          { label: "Images", value: imagesTotal, note: "observations", href: "/tigers" },
          { label: "Stations", value: stations.length, note: `${stations.filter((s) => s.status === "active").length} online`, href: "/stations" },
          { label: "Alerts", value: openAlerts.length, note: "active", href: "/alerts", warn: true },
        ].map((kpi) => (
          <Link
            key={kpi.label}
            href={kpi.href}
            className="flex flex-col gap-0.5 bg-surface px-4 py-3 transition-colors hover:bg-surface-2"
          >
            <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ink-faint">
              {kpi.label}
            </span>
            <span
              className={`font-display text-2xl font-semibold leading-none tracking-tight ${
                kpi.warn && kpi.value > 0 ? "text-warn" : "text-ink"
              }`}
            >
              {kpi.value.toLocaleString()}
            </span>
            <span className="text-[10px] text-ink-faint">{kpi.note}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
