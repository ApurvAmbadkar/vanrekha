"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { stripeMarkDataUrl } from "@/components/tigers/stripe-mark";
import { tigerColor } from "@/lib/utils/tiger-colors";
import { formatRelative } from "@/lib/utils/time";

export interface TrailPoint {
  lat: number;
  lng: number;
  timestamp: string;
  cameraId: string;
}

export interface ForestMapProps {
  stations: CameraStation[];
  tigers: Array<Tiger & { lastLat: number; lastLng: number }>;
  trails: Record<string, TrailPoint[]>;
  alerts: Alert[];
  /** Per-individual home ranges (100% MCP) — regenerated per load. */
  occupancy?: TigerOccupancy[];
  /** Pairwise territorial overlaps — a management signal. */
  overlaps?: RangeOverlap[];
  /**
   * When provided, clicking a tiger marker calls this instead of
   * opening the built-in popup — the host page shows its own panel.
   */
  onTigerSelect?: (tigerId: string) => void;
}

const ZONE_COLORS: Record<string, string> = {
  Core: "#16a34a",
  Buffer: "#d97706",
  "Village-adjacent": "#dc2626",
};

const RESERVE_COLOR = "#d9a441"; // amber — the app's surveyed-line tone

/**
 * The actual reserve boundary, loaded at runtime from a GeoJSON file
 * (public/data/pench-reserve-boundary.geojson — the community-mapped
 * surveyed boundary of Pench National Park / Tiger Reserve, OSM way
 * 155466998, © OpenStreetMap contributors, ODbL). Served same-origin, so
 * it still works fully offline.
 */
const RESERVE_GEOJSON_URL = "/data/pench-reserve-boundary.geojson";

interface ReserveBoundary {
  /** Outer ring as [lat, lng] pairs. */
  positions: [number, number][];
  /** A caption position just inside the northern edge of the reserve. */
  labelPos: [number, number];
}

/** Minimal GeoJSON reader — takes the first Polygon feature's outer ring. */
function parseReserveFeature(data: unknown): ReserveBoundary | null {
  const fc = data as {
    features?: Array<{ geometry?: { type?: string; coordinates?: unknown } }>;
  };
  const feature = fc?.features?.[0];
  if (feature?.geometry?.type !== "Polygon") return null;
  const coords = feature.geometry.coordinates as unknown;
  if (!Array.isArray(coords)) return null;
  const ring = coords[0] as unknown;
  if (!Array.isArray(ring) || ring.length < 4) return null;
  const positions = (ring as Array<[number, number]>)
    .map(([lng, lat]) => [lat, lng] as [number, number])
    .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (positions.length < 4) return null;
  const lats = positions.map((p) => p[0]);
  const lngs = positions.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  return {
    positions,
    labelPos: [maxLat - (maxLat - minLat) * 0.06, (Math.min(...lngs) + Math.max(...lngs)) / 2],
  };
}

const TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

const OVERLAP_COLOR = "#e8dcc3";

/** Stable per-tiger color index (same tiger, same color, even when the
 *  tiger has no marker in the current window). */
function colorIndexFor(tigerId: string): number {
  let h = 0;
  for (let i = 0; i < tigerId.length; i++) h = (h * 31 + tigerId.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const TIME_RANGES = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "all", label: "All time" },
] as const;

type TimeRange = (typeof TIME_RANGES)[number]["value"];

const WINDOW_DAYS: Record<TimeRange, number | null> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  all: null,
};

const LAYERS: Array<{ key: LayerKey; label: string }> = [
  { key: "reserveBoundary", label: "Reserve boundary" },
  { key: "tigerLocations", label: "Tiger locations" },
  { key: "movementTrails", label: "Movement trails" },
  { key: "stations", label: "Camera stations" },
  { key: "homeRanges", label: "Home ranges" },
  { key: "territorialOverlap", label: "Territorial overlap" },
  { key: "bufferZone", label: "Buffer zone" },
  { key: "villageZone", label: "Village-adjacent zone" },
];

type LayerKey =
  | "reserveBoundary"
  | "tigerLocations"
  | "movementTrails"
  | "stations"
  | "homeRanges"
  | "territorialOverlap"
  | "bufferZone"
  | "villageZone";

const DEFAULT_LAYERS: Record<LayerKey, boolean> = {
  reserveBoundary: true,
  tigerLocations: true,
  movementTrails: true,
  stations: true,
  homeRanges: true,
  territorialOverlap: false,
  bufferZone: false,
  villageZone: false,
};

/** Reserve outline label — non-interactive, reads like a surveyed map caption. */
function reserveLabelIcon() {
  return L.divIcon({
    className: "reserve-label",
    html: `<div style="pointer-events:none;display:flex;align-items:center;gap:5px;font-size:10px;font-weight:700;letter-spacing:0.22em;color:${RESERVE_COLOR};text-shadow:0 1px 3px rgba(0,0,0,0.8);white-space:nowrap;"><span style="display:inline-block;width:22px;height:0;border-top:1.5px solid ${RESERVE_COLOR};"></span>PENCH TIGER RESERVE</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function tigerIcon(color: string, label: string) {
  return L.divIcon({
    className: "tiger-marker",
    // The palette is mid-tone → dark text reads better than white on it.
    html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;background:${color};color:#0b0f0d;font-weight:700;font-size:11px;letter-spacing:-0.02em;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.55);">${label}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -16],
  });
}

function stationIcon(zone: string, status: CameraStation["status"]) {
  const color = status === "offline" ? "#71717a" : ZONE_COLORS[zone] ?? "#71717a";
  const opacity = status === "offline" ? 0.35 : 0.8;
  return L.divIcon({
    className: "station-marker",
    html: `<div style="width:11px;height:11px;border-radius:9999px;background:${color};opacity:${opacity};border:1.5px solid rgba(255,255,255,0.9);"></div>`,
    iconSize: [11, 11],
    iconAnchor: [5.5, 5.5],
  });
}

/** Activity centroid — a small diamond, distinct from the round markers. */
function centroidIcon(color: string) {
  return L.divIcon({
    className: "centroid-marker",
    html: `<div style="width:12px;height:12px;border-radius:2px;background:${color};border:2px solid #0b0f0d;box-shadow:0 0 0 2px rgba(255,255,255,0.85),0 2px 6px rgba(0,0,0,0.5);transform:rotate(45deg);"></div>`,
    iconSize: [12, 12],
    iconAnchor: [6, 6],
    popupAnchor: [0, -10],
  });
}

function alertIcon() {
  return L.divIcon({
    className: "alert-marker",
    // alert-marker-pulse adds a soft expanding ring (motion-safe).
    html: `<div class="alert-marker-pulse" style="display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:9999px;background:#c95c5c;color:#fff;font-weight:800;font-size:13px;border:2px solid #fff;">!</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -14],
  });
}

export function ForestMap({
  stations,
  tigers,
  trails,
  alerts,
  occupancy = [],
  overlaps = [],
  onTigerSelect,
}: ForestMapProps) {
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>(DEFAULT_LAYERS);
  const [timeRange, setTimeRange] = useState<TimeRange>("all");
  const [selectedTiger, setSelectedTiger] = useState<string>("all");
  const [reserve, setReserve] = useState<ReserveBoundary | null>(null);
  // True when the satellite tile server can't be reached (offline at a
  // rest house): the map falls back to the local topographic-style base
  // — boundary, markers and trails keep working (all local).
  const [tilesOffline, setTilesOffline] = useState(false);
  const mapRef = useRef<L.Map | null>(null);

  // Load the real reserve boundary once (same-origin fetch — offline-safe).
  useEffect(() => {
    let cancelled = false;
    fetch(RESERVE_GEOJSON_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (!cancelled) setReserve(parseReserveFeature(data));
      })
      .catch(() => {
        if (!cancelled) setReserve(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const bounds = useMemo(() => {
    // Stations + the reserve outline, so the framing shows the whole
    // reserve with its data inside it.
    const points: [number, number][] = stations.map((s) => [
      s.latitude,
      s.longitude,
    ]);
    if (reserve) points.push(...reserve.positions);
    return L.latLngBounds(points);
  }, [stations, reserve]);

  // MapContainer only applies `bounds` on mount — the boundary arrives
  // asynchronously, so refit the frame once it is in hand.
  useEffect(() => {
    if (reserve && mapRef.current) {
      mapRef.current.fitBounds(bounds, { padding: [28, 28] });
    }
  }, [reserve, bounds]);

  const toggleLayer = (key: LayerKey) =>
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));

  // Time window for trails / markers / alerts (home ranges are the
  // established territory and stay put). `now` is captured once on mount
  // — the map is client-only, so there is no hydration concern.
  const [now] = useState(() => Date.now());
  const windowDays = WINDOW_DAYS[timeRange];
  const inWindow = useCallback(
    (timestamp: string) =>
      windowDays === null ||
      now - new Date(timestamp).getTime() <= windowDays * 86400000,
    [now, windowDays],
  );

  const visibleAlerts = alerts.filter((a) => !a.location || inWindow(a.timestamp));
  const filteredTrails = useMemo(() => {
    const out: Record<string, TrailPoint[]> = {};
    for (const [id, pts] of Object.entries(trails)) {
      out[id] = pts.filter((p) => inWindow(p.timestamp));
    }
    return out;
  }, [trails, inWindow]);

  const showTiger = (id: string) => selectedTiger === "all" || selectedTiger === id;

  return (
    <div className="relative h-full w-full">
      <MapContainer
        ref={mapRef}
        bounds={bounds}
        boundsOptions={{ padding: [28, 28] }}
        scrollWheelZoom
        className={`h-full w-full ${tilesOffline ? "map-offline" : ""}`}
      >
        {tilesOffline ? null : (
          <TileLayer
            url={TILE_URL}
            attribution='Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics'
            eventHandlers={{ tileerror: () => setTilesOffline(true) }}
          />
        )}

        {/* Reserve boundary — the actual surveyed outline loaded from
            GeoJSON (see legend note for source), always on by default. */}
        {layers.reserveBoundary && reserve ? (
          <>
            <Polygon
              positions={reserve.positions}
              pathOptions={{
                color: RESERVE_COLOR,
                weight: 2,
                dashArray: "10 5",
                fillColor: RESERVE_COLOR,
                fillOpacity: 0.04,
              }}
            />
            <Marker position={reserve.labelPos} icon={reserveLabelIcon()} />
          </>
        ) : null}

        {/* Buffer / village zone halos — surveyed coverage, not exact boundaries. */}
        {layers.bufferZone
          ? stations
              .filter((s) => s.zone === "Buffer")
              .map((s) => (
                <Circle
                  key={`buf-${s.id}`}
                  center={[s.latitude, s.longitude]}
                  radius={1500}
                  pathOptions={{
                    color: "#d97706",
                    weight: 1.2,
                    dashArray: "4 6",
                    fillColor: "#d97706",
                    fillOpacity: 0.05,
                  }}
                />
              ))
          : null}
        {layers.villageZone
          ? stations
              .filter((s) => s.zone === "Village-adjacent")
              .map((s) => (
                <Circle
                  key={`vil-${s.id}`}
                  center={[s.latitude, s.longitude]}
                  radius={1500}
                  pathOptions={{
                    color: "#dc2626",
                    weight: 1.2,
                    dashArray: "4 6",
                    fillColor: "#dc2626",
                    fillOpacity: 0.05,
                  }}
                />
              ))
          : null}

        {/* Home ranges — 100% MCP of each individual's capture locations. */}
        {layers.homeRanges
          ? occupancy.map((occ) => {
              if (!occ.hull || !showTiger(occ.tigerId)) return null;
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
                        {occ.areaKm2 !== null
                          ? `~${occ.areaKm2} km²`
                          : "too few points for a range"}
                      </div>
                      <div className="text-xs text-ink-faint">
                        {occ.captureCount} capture(s) · {occ.stations.length} station(s)
                      </div>
                    </div>
                  </Popup>
                </Polygon>
              );
            })
          : null}

        {/* Activity centroid — the mean capture position, distinct from
            the last-seen tiger marker. */}
        {layers.homeRanges
          ? occupancy.map((occ) => {
              if (!occ.centroid || !showTiger(occ.tigerId)) return null;
              const idx = tigers.findIndex((t) => t.id === occ.tigerId);
              const color = tigerColor(idx >= 0 ? idx : colorIndexFor(occ.tigerId));
              return (
                <Marker
                  key={`cent-${occ.tigerId}`}
                  position={[occ.centroid.lat, occ.centroid.lng]}
                  icon={centroidIcon(color)}
                >
                  <Tooltip direction="top" offset={[0, -10]}>
                    {occ.name} ({occ.tigerId}) — activity centroid
                  </Tooltip>
                </Marker>
              );
            })
          : null}

        {/* Territorial overlap — the intersection of two home ranges. */}
        {layers.territorialOverlap
          ? overlaps
              .filter((ov) => showTiger(ov.tigerA) || showTiger(ov.tigerB))
              .map((ov) => (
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
              ))
          : null}

        {layers.stations
          ? stations.map((station) => (
              <Marker
                key={station.id}
                position={[station.latitude, station.longitude]}
                icon={stationIcon(station.zone, station.status)}
              >
                <Tooltip direction="top" offset={[0, -8]}>
                  <span className="font-medium">{station.name}</span>
                  <span className="ml-1 text-ink-muted">({station.id})</span>
                </Tooltip>
              </Marker>
            ))
          : null}

        {visibleAlerts.map((alert) =>
          alert.location ? (
            <Marker
              key={alert.id}
              position={[alert.location.latitude, alert.location.longitude]}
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
          ) : null,
        )}

        {tigers.map((tiger, i) => {
          if (!showTiger(tiger.id)) return null;
          const color = tigerColor(i);
          const trail = filteredTrails[tiger.id] ?? [];
          // Marker sits at the tiger's last sighting in the current window.
          const last = trail[trail.length - 1];
          if (!last) return null;
          return (
            <div key={tiger.id}>
              {layers.movementTrails ? (
                <Polyline
                  positions={trail.map((p) => [p.lat, p.lng])}
                  pathOptions={{ color, weight: 3, opacity: 0.85, className: "trail-draw" }}
                />
              ) : null}
              {layers.tigerLocations ? (
                <Marker
                  position={[last.lat, last.lng]}
                  icon={tigerIcon(color, tiger.id)}
                  eventHandlers={
                    onTigerSelect
                      ? { click: () => onTigerSelect(tiger.id) }
                      : undefined
                  }
                >
                  {onTigerSelect ? null : (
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
                          Match confidence (avg):{" "}
                          <span className="data">{Math.round(tiger.confidence * 100)}%</span>
                        </div>
                        <div className="text-sm text-ink-muted">
                          Last seen: <span className="data">{formatRelative(last.timestamp)}</span>
                        </div>
                        <div className="text-sm text-ink-muted">
                          Sightings in view: <span className="data">{trail.length}</span>
                        </div>
                        <Link
                          href={`/tigers/${tiger.id}`}
                          className="mt-1 inline-block text-sm font-medium text-accent hover:underline"
                        >
                          View profile →
                        </Link>
                      </div>
                    </Popup>
                  )}
                </Marker>
              ) : null}
            </div>
          );
        })}
      </MapContainer>

      {/* Offline fallback badge — the satellite tiles failed; boundary,
          markers and trails are all local and keep working. */}
      {tilesOffline ? (
        <span className="absolute bottom-7 left-3 z-[1000] rounded-md border border-edge bg-surface/95 px-2 py-1 text-[10px] font-medium text-warn shadow">
          offline map — local boundary &amp; markers only
        </span>
      ) : null}

      {/* Floating layer control panel */}
      <div className="absolute right-3 top-3 z-[1000] max-h-[calc(100%-1.5rem)] w-60 overflow-y-auto rounded-lg border border-edge bg-surface/95 p-3 shadow-xl backdrop-blur">
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
          Map layers
        </p>
        <div className="mb-2.5 flex flex-col gap-1.5">
          {LAYERS.map(({ key, label }) => (
            <label
              key={key}
              className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-muted"
            >
              <input
                type="checkbox"
                checked={layers[key]}
                onChange={() => toggleLayer(key)}
                className="h-3.5 w-3.5 accent-[#3d7a48]"
              />
              <span className={layers[key] ? "" : "opacity-50"}>{label}</span>
            </label>
          ))}
        </div>

        <label className="mb-2 block text-[12px] text-ink-muted">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Time range
          </span>
          <select
            value={timeRange}
            onChange={(e) => setTimeRange(e.target.value as TimeRange)}
            className="w-full rounded-md border border-edge bg-forest px-2 py-1.5 text-[12px] text-ink"
          >
            {TIME_RANGES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>

        <label className="mb-2 block text-[12px] text-ink-muted">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Tiger
          </span>
          <select
            value={selectedTiger}
            onChange={(e) => setSelectedTiger(e.target.value)}
            className="w-full rounded-md border border-edge bg-forest px-2 py-1.5 text-[12px] text-ink"
          >
            <option value="all">All tigers</option>
            {tigers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.id})
              </option>
            ))}
          </select>
        </label>

        <div className="border-t border-edge pt-2">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Stations
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t-2 border-dashed border-[#d9a441]" />{" "}
              Reserve
            </span>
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
          <p className="mt-1.5 text-[10px] leading-snug text-ink-faint">
            Boundary: Pench National Park / Tiger Reserve, © OpenStreetMap
            contributors (ODbL) — community-mapped, simplified for display,
            not the official survey boundary.
          </p>
        </div>
      </div>
    </div>
  );
}
