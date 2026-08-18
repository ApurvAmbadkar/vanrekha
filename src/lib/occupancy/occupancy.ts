/**
 * Tiger-wise area occupancy — regenerated on every run.
 *
 * This module turns the observation log into a per-individual occupancy
 * report, computed PURELY from the current observations on every call:
 *
 *   - the SET of locations where each individual was captured
 *   - a mapped HOME RANGE estimate — the 100% Minimum Convex Polygon of
 *     its capture locations (the standard, simple home-range estimator;
 *     an honest stand-in for KDE, see README)
 *   - the CENTROID of its activity (mean capture position)
 *   - the estimated AREA occupied (polygon area in km²)
 *
 * Overlap between individuals is computed as the geometric intersection
 * of their convex home ranges (Sutherland–Hodgman clipping — both hulls
 * are convex) — territorial overlap is itself a management signal, and
 * the report makes every overlapping pair explicit with the shared area
 * and each tiger's fraction of range overlapped.
 *
 * Because everything derives from the observations at call time, every
 * processing run (a /analyze save, a /batch run) is automatically
 * reflected in the next regeneration — there is no stale cached
 * occupancy to invalidate. The analytics page recomputes on every load
 * and the export CLI materializes GeoJSON/CSV for forest staff.
 */
import {
  activityCentroid,
  convexHull,
  polygonAreaKm2,
  type LatLng,
} from "@/lib/utils/geo";
import type { Observation, Tiger } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface TigerOccupancy {
  tigerId: string;
  name: string;
  /** Every distinct capture location (deduplicated). */
  captures: LatLng[];
  /** Number of observations used (captures can repeat a station). */
  captureCount: number;
  /** Distinct camera stations visited. */
  stations: string[];
  /** Mean capture position — the centroid of activity. */
  centroid: LatLng | null;
  /** 100% MCP home range (CCW), or null with fewer than 3 distinct points. */
  hull: LatLng[] | null;
  /** Home-range area in km² (null when no hull). */
  areaKm2: number | null;
  firstSeen: string;
  lastSeen: string;
}

export interface RangeOverlap {
  tigerA: string;
  tigerB: string;
  /** Area of the intersection of the two home ranges, km². */
  areaKm2: number;
  /** Shared area as a fraction of A's home range (0–1). */
  fractionOfA: number;
  /** Shared area as a fraction of B's home range (0–1). */
  fractionOfB: number;
  /** Intersection polygon (CCW) for mapping. */
  polygon: LatLng[];
}

export interface OccupancyReport {
  /** ISO timestamp of this regeneration. */
  generatedAt: string;
  tigers: TigerOccupancy[];
  overlaps: RangeOverlap[];
}

/* ------------------------------------------------------------------ */
/* Per-tiger occupancy                                                 */
/* ------------------------------------------------------------------ */

function dedupePoints(points: LatLng[]): LatLng[] {
  const seen = new Set<string>();
  const out: LatLng[] = [];
  for (const p of points) {
    const key = `${p.lat},${p.lng}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

export function computeTigerOccupancy(
  observations: Observation[],
  tiger: Tiger,
): TigerOccupancy | null {
  const mine = observations
    .filter((o) => o.tigerId === tiger.id && o.species === "tiger")
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  if (mine.length === 0) return null;

  const captures = dedupePoints(
    mine.map((o) => ({ lat: o.latitude, lng: o.longitude })),
  );
  const hull = convexHull(captures);
  const centroid = activityCentroid(captures);
  const stations = [...new Set(mine.map((o) => o.cameraId))].sort();

  return {
    tigerId: tiger.id,
    name: tiger.name,
    captures,
    captureCount: mine.length,
    stations,
    centroid,
    hull: hull.length >= 3 ? hull : null,
    areaKm2: hull.length >= 3 ? roundKm2(polygonAreaKm2(hull)) : null,
    firstSeen: mine[0].timestamp,
    lastSeen: mine[mine.length - 1].timestamp,
  };
}

export function computeOccupancy(
  observations: Observation[],
  tigers: Tiger[],
): TigerOccupancy[] {
  return tigers
    .map((t) => computeTigerOccupancy(observations, t))
    .filter((o): o is TigerOccupancy => o !== null);
}

/* ------------------------------------------------------------------ */
/* Range overlap (convex polygon intersection)                         */
/* ------------------------------------------------------------------ */

/**
 * Sutherland–Hodgman clipping: intersect the convex `subject` polygon
 * with the convex `clip` polygon (both CCW). The intersection of two
 * convex polygons is convex, so clipping by each edge of `clip` in turn
 * yields it exactly.
 */
export function clipConvexPolygon(subject: LatLng[], clip: LatLng[]): LatLng[] {
  let output = subject;
  for (let e = 0; e < clip.length; e++) {
    const a = clip[e];
    const b = clip[(e + 1) % clip.length];
    const input = output;
    output = [];
    for (let i = 0; i < input.length; i++) {
      const p = input[i];
      const q = input[(i + 1) % input.length];
      const pInside = isInside(a, b, p);
      const qInside = isInside(a, b, q);
      if (pInside && qInside) {
        output.push(q);
      } else if (pInside && !qInside) {
        output.push(intersection(a, b, p, q));
      } else if (!pInside && qInside) {
        output.push(intersection(a, b, p, q));
        output.push(q);
      }
    }
    if (output.length < 3) return [];
  }
  return dedupePoints(output);
}

/** Point on the left side of directed edge a→b (CCW polygon interior). */
function isInside(a: LatLng, b: LatLng, p: LatLng): boolean {
  return (b.lat - a.lat) * (p.lng - a.lng) - (b.lng - a.lng) * (p.lat - a.lat) >= 0;
}

/** Intersection of segment p→q with the infinite line through a→b. */
function intersection(a: LatLng, b: LatLng, p: LatLng, q: LatLng): LatLng {
  const d1x = b.lat - a.lat;
  const d1y = b.lng - a.lng;
  const d2x = q.lat - p.lat;
  const d2y = q.lng - p.lng;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-12) return q; // parallel — shouldn't happen on a hull
  const t = ((p.lat - a.lat) * d2y - (p.lng - a.lng) * d2x) / denom;
  return { lat: a.lat + t * d1x, lng: a.lng + t * d1y };
}

const OVERLAP_AREA_EPSILON_KM2 = 0.01;

export function computeRangeOverlaps(
  occupancies: TigerOccupancy[],
): RangeOverlap[] {
  const withHull = occupancies.filter((o) => o.hull !== null);
  const overlaps: RangeOverlap[] = [];
  for (let i = 0; i < withHull.length; i++) {
    for (let j = i + 1; j < withHull.length; j++) {
      const a = withHull[i];
      const b = withHull[j];
      const polygon = clipConvexPolygon(a.hull!, b.hull!);
      if (polygon.length < 3) continue;
      const areaKm2 = roundKm2(polygonAreaKm2(polygon));
      if (areaKm2 < OVERLAP_AREA_EPSILON_KM2) continue;
      overlaps.push({
        tigerA: a.tigerId,
        tigerB: b.tigerId,
        areaKm2,
        fractionOfA: roundFraction(areaKm2 / (a.areaKm2 ?? areaKm2)),
        fractionOfB: roundFraction(areaKm2 / (b.areaKm2 ?? areaKm2)),
        polygon,
      });
    }
  }
  return overlaps.sort(
    (x, y) => y.areaKm2 - x.areaKm2 || x.tigerA.localeCompare(y.tigerA),
  );
}

function roundKm2(area: number): number {
  return Math.round(area * 100) / 100;
}

function roundFraction(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** Full regeneration: per-tiger occupancy + pairwise overlaps. */
export function regenerateOccupancy(
  observations: Observation[],
  tigers: Tiger[],
): OccupancyReport {
  const tigerOccupancy = computeOccupancy(observations, tigers);
  return {
    generatedAt: new Date().toISOString(),
    tigers: tigerOccupancy,
    overlaps: computeRangeOverlaps(tigerOccupancy),
  };
}

/* ------------------------------------------------------------------ */
/* Forest-staff export (CSV + GeoJSON)                                 */
/* ------------------------------------------------------------------ */

/** Per-tiger summary CSV — one row per individual. */
export function occupancyCsv(report: OccupancyReport): string {
  const header = [
    "tiger_id",
    "name",
    "capture_count",
    "stations",
    "area_km2",
    "centroid_lat",
    "centroid_lng",
    "first_seen",
    "last_seen",
    "overlapping_with",
  ];
  const byTiger = new Map<string, RangeOverlap[]>();
  for (const ov of report.overlaps) {
    addOverlap(byTiger, ov.tigerA, ov);
    addOverlap(byTiger, ov.tigerB, ov);
  }
  const rows = report.tigers.map((t) => {
    const overlaps = (byTiger.get(t.tigerId) ?? [])
      .map((ov) =>
        ov.tigerA === t.tigerId ? `${ov.tigerB}(${ov.areaKm2}km2)` : `${ov.tigerA}(${ov.areaKm2}km2)`,
      )
      .sort()
      .join("; ");
    return [
      t.tigerId,
      t.name,
      String(t.captureCount),
      String(t.stations.length),
      t.areaKm2 === null ? "" : t.areaKm2.toFixed(2),
      t.centroid?.lat.toFixed(6) ?? "",
      t.centroid?.lng.toFixed(6) ?? "",
      t.firstSeen,
      t.lastSeen,
      overlaps,
    ];
  });
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
}

/** Pairwise overlap CSV — the territorial management signal. */
export function overlapCsv(report: OccupancyReport): string {
  const header = [
    "tiger_a",
    "tiger_b",
    "overlap_area_km2",
    "fraction_of_a",
    "fraction_of_b",
  ];
  const rows = report.overlaps.map((ov) => [
    ov.tigerA,
    ov.tigerB,
    ov.areaKm2.toFixed(2),
    ov.fractionOfA.toFixed(3),
    ov.fractionOfB.toFixed(3),
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
}

function addOverlap(map: Map<string, RangeOverlap[]>, key: string, ov: RangeOverlap): void {
  const list = map.get(key) ?? [];
  list.push(ov);
  map.set(key, list);
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

interface GeoJsonFeature {
  type: "Feature";
  geometry: { type: string; coordinates: number[][][] | number[][] | number[] };
  properties: Record<string, unknown>;
}

/**
 * GeoJSON FeatureCollection (QGIS-friendly): one Polygon per individual
 * home range, one Polygon per overlap, one Point per capture location —
 * everything forest-department staff need in standard GIS tooling.
 */
export function occupancyGeoJson(report: OccupancyReport): string {
  const features: GeoJsonFeature[] = [];
  for (const t of report.tigers) {
    if (t.hull) {
      features.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [polygonCoords(t.hull)],
        },
        properties: {
          kind: "home_range",
          tiger_id: t.tigerId,
          name: t.name,
          area_km2: t.areaKm2,
          capture_count: t.captureCount,
          stations: t.stations.length,
          centroid_lat: t.centroid?.lat,
          centroid_lng: t.centroid?.lng,
          first_seen: t.firstSeen,
          last_seen: t.lastSeen,
        },
      });
    }
    for (const c of t.captures) {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [c.lng, c.lat] },
        properties: {
          kind: "capture",
          tiger_id: t.tigerId,
          name: t.name,
        },
      });
    }
  }
  for (const ov of report.overlaps) {
    features.push({
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [polygonCoords(ov.polygon)],
      },
      properties: {
        kind: "overlap",
        tiger_a: ov.tigerA,
        tiger_b: ov.tigerB,
        area_km2: ov.areaKm2,
        fraction_of_a: ov.fractionOfA,
        fraction_of_b: ov.fractionOfB,
      },
    });
  }
  return JSON.stringify(
    { type: "FeatureCollection", features, generated_at: report.generatedAt },
    null,
    2,
  );
}

/** [lng, lat] ring (GeoJSON order), closed back to the first vertex. */
function polygonCoords(hull: LatLng[]): number[][] {
  const ring = hull.map((p) => [p.lng, p.lat]);
  ring.push(ring[0]);
  return ring;
}
