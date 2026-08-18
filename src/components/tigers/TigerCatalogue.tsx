"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { TigerStripeMark } from "./TigerStripeMark";
import { surfaceClass } from "@/components/ui/Surface";
import { AlertTriangleIcon } from "@/components/ui/icons";
import { formatRelative } from "@/lib/utils/time";

export interface CatalogueTiger {
  id: string;
  /** Official Pench reserve ID (e.g. "T-15" for Collarwali), if documented. */
  reserveId?: string;
  name: string;
  sex: string;
  status: "active" | "inactive" | "unknown";
  /** Average DINOv2 match confidence (0–1). */
  confidence: number;
  lastSeen: string;
  observations: number;
  homeRange: number | null;
  openAlerts: number;
  color: string;
}

const SORTS = [
  { key: "lastSeen", label: "Last seen" },
  { key: "observations", label: "Observations" },
  { key: "confidence", label: "Match confidence" },
  { key: "name", label: "Name" },
] as const;

type SortKey = (typeof SORTS)[number]["key"];

export function TigerCatalogue({ tigers }: { tigers: CatalogueTiger[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [sort, setSort] = useState<SortKey>("lastSeen");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = tigers.filter((t) => {
      if (status === "active" && t.status !== "active") return false;
      if (status === "inactive" && t.status !== "inactive") return false;
      if (q && !`${t.name} ${t.id} ${t.reserveId ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      switch (sort) {
        case "observations":
          return b.observations - a.observations;
        case "confidence":
          return b.confidence - a.confidence;
        case "name":
          return a.name.localeCompare(b.name);
        case "lastSeen":
        default:
          return b.lastSeen.localeCompare(a.lastSeen);
      }
    });
  }, [tigers, query, status, sort]);

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar — search, filter, sort */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search individual…"
          aria-label="Search individuals"
          className="h-9 w-full max-w-[260px] rounded-lg border border-edge bg-surface px-3 text-sm text-ink placeholder:text-ink-faint focus:border-accent/50"
        />
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
          aria-label="Filter by status"
          className="h-9 rounded-lg border border-edge bg-surface px-2.5 text-sm text-ink"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          aria-label="Sort by"
          className="h-9 rounded-lg border border-edge bg-surface px-2.5 text-sm text-ink"
        >
          {SORTS.map((s) => (
            <option key={s.key} value={s.key}>
              Sort: {s.label}
            </option>
          ))}
        </select>
        <p className="ml-auto text-xs text-ink-faint">
          <span className="data">{rows.length}</span> of{" "}
          <span className="data">{tigers.length}</span> individuals
        </p>
      </div>

      {/* Catalogue grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((t) => {
          const hasDeviation = t.openAlerts > 0;
          return (
            <Link
              key={t.id}
              href={`/tigers/${t.id}`}
              className={surfaceClass(
                "raised",
                "group flex flex-col overflow-hidden transition-all duration-fast hover:shadow-spotlight motion-safe:hover:-translate-y-0.5",
              )}
            >
              <div className="h-28 bg-forest">
                <TigerStripeMark tigerId={t.id} name={t.name} color={t.color} />
              </div>
              <div className="flex flex-1 flex-col gap-1.5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate font-semibold leading-tight text-ink">
                      {t.name}
                    </h2>
                    <p className="data text-[11px] text-ink-faint">
                      {t.reserveId ?? t.id}
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium ${
                      t.status === "active" ? "text-accent" : "text-ink-faint"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        t.status === "active" ? "bg-accent" : "bg-ink-faint/40"
                      }`}
                      aria-hidden
                    />
                    <span className="capitalize">{t.status}</span>
                  </span>
                </div>
                <p className="text-[11px] capitalize text-ink-muted">{t.sex}</p>
                <p className="text-[11px] text-ink-muted">
                  Last seen{" "}
                  <span className="data">{formatRelative(t.lastSeen)}</span>
                </p>

                <div className="mt-auto flex items-center justify-between gap-2 border-t border-edge pt-2 text-[11px]">
                  <span className="data text-ink-faint">
                    {t.observations} obs{t.homeRange !== null ? ` · ~${t.homeRange} km²` : ""}
                  </span>
                  {hasDeviation ? (
                    <span className="inline-flex items-center gap-1 font-medium text-warn">
                      <AlertTriangleIcon size={11} className="shrink-0" />
                      <span className="data">{t.openAlerts}</span>
                    </span>
                  ) : null}
                  <span className="font-medium text-accent opacity-0 transition-opacity group-hover:opacity-100">
                    View →
                  </span>
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-edge bg-surface px-4 py-6 text-center text-sm text-ink-faint">
          No individuals match the current search and filters.
        </p>
      ) : null}
    </div>
  );
}
