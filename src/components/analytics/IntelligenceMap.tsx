"use client";

import { useMemo } from "react";
import Link from "next/link";
import L from "leaflet";
import {
  Circle,
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
} from "react-leaflet";
import type { Alert, CameraStation, Tiger } from "@/lib/types";
import type { RangeOverlap, TigerOccupancy } from "@/lib/occupancy/occupancy";
import type { HeatmapCell } from "@/lib/analytics/types";
import { stripeMarkDataUrl } from "@/components/tigers/stripe-mark";
import { tigerColor } from "@/lib/utils/tiger-colors";
import { formatRelative } from "@/lib/utils/time";

export interface TrailPoint {
  lat: number;
  lng: number;
  timestamp: string;
  cameraId: string;
}

interface IntelligenceMapProps {
  stations: CameraStation[];
  tigers: Array<Tiger & { lastLat: number; lastLng: number }>;
  trails: Record<string, TrailPoint[]>;
  alerts: Alert[];
  /** Observed tiger-activity density cells (NOT population density). */
  density: HeatmapCell[];
  /** Per-individual home ranges (100% MCP) — regenerated per load. */
  occupancy?: TigerOccupancy[];
  /** Pairwise territorial overlaps — a management signal. */
  overlaps?: RangeOverlap[];
}

const TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

const ZONE_COLORS: Record<string, string> = {
  Core: "#16a34a",
  Buffer: "#d97706",
  "Village-adjacent": "#dc2626",
};

/** Density buckets for the legend — observed activity, not population. */
export function densityBucket(count: number): "LOW" | "MEDIUM" | "HIGH" {
  if (count >= 5) return "HIGH";
  if (count >= 2) return "MEDIUM";
  return "LOW";
}

const DENSITY_COLOR: Record<"LOW" | "MEDIUM" | "HIGH", string> = {
  LOW: "#6faf7b",
  MEDIUM: "#d9a441",
  HIGH: "#c95c5c",
};

function stationIcon(zone: string, status: CameraStation["status"]) {
  const color = status === "offline" ? "#71717a" : ZONE_COLORS[zone] ?? "#71717a";
  const opacity = status === "offline" ? 0.35 : 0.8;
  return L.divIcon({
    className: "station-marker",
    html: `<div style="width:10px;height:10px;border-radius:9999px;background:${color};opacity:${opacity};border:1.5px solid rgba(255,255,255,0.9);"></div>`,
    iconSize: [10, 10],
    iconAnchor: [5, 5],
  });
}

function tigerIcon(color: string, label: string) {
  return L.divIcon({
    className: "tiger-marker",
    // The palette is mid-tone → dark text reads better than white on it.
    html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${color};color:#0b0f0d;font-weight:700;font-size:10px;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.55);">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function alertIcon() {
  return L.divIcon({
    className: "alert-marker",
    // alert-marker-pulse adds a soft expanding ring (motion-safe).
    html: `<div class="alert-marker-pulse" style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:9999px;background:#c95c5c;color:#fff;font-weight:800;font-size:12px;border:2px solid #fff;">!</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -13],
  });
}

/** Stable per-tiger color index (same tiger, same color, even when the
 *  tiger has no marker in the current window). */
function colorIndexFor(tigerId: string): number {
  let h = 0;
  for (let i = 0; i < tigerId.length; i++) h = (h * 31 + tigerId.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const OVERLAP_COLOR = "#e8dcc3";

export function IntelligenceMap({
  stations,
  tigers,
  trails,
  alerts,
  density,
  occupancy = [],
  overlaps = [],
}: IntelligenceMapProps) {
  const bounds = useMemo(() => {
    const points: [number, number][] = stations.map((s) => [
      s.latitude,
      s.longitude,
    ]);
    for (const cell of density) points.push([cell.lat, cell.lng]);
    return L.latLngBounds(points);
  }, [stations, density]);

  return (
    <div className="relative h-full w-full">
      <MapContainer
        bounds={bounds}
        boundsOptions={{ padding: [24, 24] }}
        scrollWheelZoom
        className="h-full w-full"
      >
        <TileLayer
          url={TILE_URL}
          attribution='Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics'
        />

        {/* Density layer — observed tiger-activity density. */}
        {density.map((cell) => {
          const bucket = densityBucket(cell.count);
          const color = DENSITY_COLOR[bucket];
          return (
            <Circle
              key={`${cell.lat},${cell.lng}`}
              center={[cell.lat, cell.lng]}
              radius={220 + Math.min(cell.count * 60, 480)}
              pathOptions={{
                color,
                weight: 0,
                fillColor: color,
                fillOpacity: 0.22 + Math.min(cell.count * 0.05, 0.4),
              }}
            >
              <Tooltip direction="top" offset={[0, -4]}>
                <span>
                  {cell.count} observed tiger capture
                  {cell.count === 1 ? "" : "s"} in this area
                </span>
              </Tooltip>
            </Circle>
          );
        })}

        {/* Home ranges — 100% MCP of each individual's capture locations. */}
        {occupancy.map((occ) => {
          if (!occ.hull) return null;
          const idx = tigers.findIndex((t) => t.id === occ.tigerId);
          const color = tigerColor(idx >= 0 ? idx : colorIndexFor(occ.tigerId));
          return (
            <Polygon
              key={occ.tigerId}
              positions={occ.hull.map((p) => [p.lat, p.lng])}
              pathOptions={{ color, weight: 2, fillColor: color, fillOpacity: 0.16 }}
            >
              <Popup>
                <div className="max-w-[220px] space-y-1">
                  <div className="font-semibold">
                    {occ.name} ({occ.tigerId}) — home range
                  </div>
                  <div className="text-sm text-ink-muted">
                    {occ.areaKm2 !== null ? `~${occ.areaKm2} km² (100% MCP)` : "too few points for a range"}
                  </div>
                  <div className="text-xs text-ink-faint">
                    {occ.captureCount} capture(s) at {occ.stations.length} station(s) ·
                    centroid {occ.centroid ? `${occ.centroid.lat.toFixed(3)}, ${occ.centroid.lng.toFixed(3)}` : "—"}
                  </div>
                </div>
              </Popup>
            </Polygon>
          );
        })}

        {/* Territorial overlap — the intersection of two home ranges. */}
        {overlaps.map((ov) => (
          <Polygon
            key={`${ov.tigerA}-${ov.tigerB}`}
            positions={ov.polygon.map((p) => [p.lat, p.lng])}
            pathOptions={{
              color: OVERLAP_COLOR,
              weight: 2.5,
              dashArray: "6 4",
              fillColor: OVERLAP_COLOR,
              fillOpacity: 0.4,
            }}
          >
            <Popup>
              <div className="max-w-[220px] space-y-1">
                <div className="font-semibold">Territorial overlap</div>
                <div className="text-sm text-ink-muted">
                  {ov.tigerA} × {ov.tigerB} — {ov.areaKm2} km² shared
                </div>
                <div className="text-xs text-ink-faint">
                  {Math.round(ov.fractionOfA * 100)}% of {ov.tigerA} ·{" "}
                  {Math.round(ov.fractionOfB * 100)}% of {ov.tigerB}
                </div>
              </div>
            </Popup>
          </Polygon>
        ))}

        {stations.map((station) => (
          <Marker
            key={station.id}
            position={[station.latitude, station.longitude]}
            icon={stationIcon(station.zone, station.status)}
          >
            <Tooltip direction="top" offset={[0, -6]}>
              <span className="font-medium">{station.name}</span>
              <span className="ml-1 text-ink-muted">({station.id})</span>
            </Tooltip>
          </Marker>
        ))}

        {alerts
          .filter((a) => a.location)
          .map((alert) => (
            <Marker
              key={alert.id}
              position={[alert.location!.latitude, alert.location!.longitude]}
              icon={alertIcon()}
            >
              <Popup>
                <div className="max-w-[220px] space-y-1">
                  <div className="font-semibold">
                    {alert.tigerId ? `${alert.tigerId} — ` : ""}
                    {alert.type.replaceAll("_", " ")}
                  </div>
                  <p className="text-sm text-ink-muted">{alert.description}</p>
                  <p className="text-xs text-ink-faint">
                    {formatRelative(alert.timestamp)}
                  </p>
                </div>
              </Popup>
            </Marker>
          ))}

        {tigers.map((tiger, i) => {
          const color = tigerColor(i);
          const trail = trails[tiger.id] ?? [];
          return (
            <div key={tiger.id}>
              <Polyline
                positions={trail.map((p) => [p.lat, p.lng])}
                pathOptions={{ color, weight: 3, opacity: 0.85, className: "trail-draw" }}
              />
              <Marker
                position={[tiger.lastLat, tiger.lastLng]}
                icon={tigerIcon(color, tiger.id)}
              >
                <Popup>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={stripeMarkDataUrl(tiger.id, color, { label: false })}
                        alt=""
                        className="h-7 w-7 shrink-0 rounded border border-edge"
                      />
                      <div className="font-semibold">
                        {tiger.name} ({tiger.id})
                      </div>
                    </div>
                    <div className="text-sm text-ink-muted">
                      Observations in view: <span className="data">{trail.length}</span>
                    </div>
                    <Link
                      href={`/tigers/${tiger.id}`}
                      className="mt-1 inline-block text-sm font-medium text-accent hover:underline"
                    >
                      View profile →
                    </Link>
                  </div>
                </Popup>
              </Marker>
            </div>
          );
        })}
      </MapContainer>

      {/* Legend */}
      <div className="absolute right-3 top-3 z-[1000] w-44 rounded-lg border border-edge bg-surface/95 p-3 shadow-xl backdrop-blur">
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
          Activity density
        </p>
        <div className="mb-2 flex flex-col gap-1 text-[11px] text-ink-muted">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#6faf7b]" /> LOW activity
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#d9a441]" /> MEDIUM activity
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#c95c5c]" /> HIGH activity
          </span>
        </div>
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
          Stations
        </p>
        <div className="mb-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#16a34a]" /> Core
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#d97706]" /> Buffer
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#dc2626]" /> Village
          </span>
        </div>
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
          Home ranges
        </p>
        <div className="mb-2 flex flex-col gap-1 text-[11px] text-ink-muted">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-4 rounded-sm border border-ink-muted bg-ink-muted/20" />
            100% MCP per tiger
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-4 rounded-sm border border-[#e8dcc3] bg-[#e8dcc3]/60"
              style={{ borderStyle: "dashed" }}
            />
            Territorial overlap
          </span>
        </div>
        <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
          Density = observed tiger activity, not population density
        </p>
      </div>
    </div>
  );
}
