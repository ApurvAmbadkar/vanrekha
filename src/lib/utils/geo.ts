export interface LatLng {
  lat: number;
  lng: number;
}

export interface BBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/** Haversine distance between two points, in km. */
export function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Bounding box of points, or null with fewer than 2 points. */
export function bboxOf(points: LatLng[]): BBox | null {
  if (points.length < 2) return null;
  return {
    minLat: Math.min(...points.map((p) => p.lat)),
    maxLat: Math.max(...points.map((p) => p.lat)),
    minLng: Math.min(...points.map((p) => p.lng)),
    maxLng: Math.max(...points.map((p) => p.lng)),
  };
}

/**
 * Distance from a point to the nearest edge/corner of a bounding box, in km.
 * Returns 0 when the point is inside the box.
 */
export function distanceToBBoxKm(point: LatLng, bbox: BBox): number {
  const nearestLat = Math.min(Math.max(point.lat, bbox.minLat), bbox.maxLat);
  const nearestLng = Math.min(Math.max(point.lng, bbox.minLng), bbox.maxLng);
  return distanceKm(point, { lat: nearestLat, lng: nearestLng });
}

/* ------------------------------------------------------------------ */
/* Convex hull + polygon area (home-range geometry)                    */
/* ------------------------------------------------------------------ */

/**
 * Convex hull of a set of points (Andrew's monotone chain), returned in
 * counter-clockwise order without repeating the first vertex. Returns an
 * empty array when fewer than 3 distinct points exist — a hull needs at
 * least a triangle.
 */
export function convexHull(points: LatLng[]): LatLng[] {
  const sorted = [...new Map(points.map((p) => [`${p.lat},${p.lng}`, p])).values()].sort(
    (a, b) => a.lat - b.lat || a.lng - b.lng,
  );
  if (sorted.length < 3) return [];

  const cross = (o: LatLng, a: LatLng, b: LatLng): number =>
    (a.lat - o.lat) * (b.lng - o.lng) - (a.lng - o.lng) * (b.lat - o.lat);

  const lower: LatLng[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: LatLng[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * Area of a closed convex polygon in km² (shoelace on an equirectangular
 * projection centered at the polygon's mean latitude — accurate enough at
 * reserve scale). Returns 0 for degenerate polygons.
 */
export function polygonAreaKm2(polygon: LatLng[]): number {
  if (polygon.length < 3) return 0;
  const midLat =
    polygon.reduce((s, p) => s + p.lat, 0) / polygon.length;
  const kmPerDegLat = 111.0;
  const kmPerDegLng = 111.0 * Math.cos((midLat * Math.PI) / 180);
  const proj = polygon.map((p) => ({
    x: p.lng * kmPerDegLng,
    y: p.lat * kmPerDegLat,
  }));
  let sum = 0;
  for (let i = 0; i < proj.length; i++) {
    const j = (i + 1) % proj.length;
    sum += proj[i].x * proj[j].y - proj[j].x * proj[i].y;
  }
  return Math.abs(sum) / 2;
}

/** Mean position of a set of points (the centroid of activity). */
export function activityCentroid(points: LatLng[]): LatLng | null {
  if (points.length === 0) return null;
  return {
    lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
    lng: points.reduce((s, p) => s + p.lng, 0) / points.length,
  };
}

/**
 * Home-range estimate (km²) from observed positions — the 100% Minimum
 * Convex Polygon of the captures (the standard, simple home-range
 * estimator). With exactly 2 points there is no polygon, so it falls
 * back to the bounding-box area (the two points and their antipodes).
 * Returns null when there aren't enough points to form a shape.
 */
export function estimateHomeRangeKm2(points: LatLng[]): number | null {
  if (points.length < 2) return null;
  const hull = convexHull(points);
  if (hull.length >= 3) return roundKm2(polygonAreaKm2(hull));

  // 2-point fallback: the bounding box spanned by the two points.
  const latKm = Math.abs(points[0].lat - points[1].lat) * 111;
  const midLat = (points[0].lat + points[1].lat) / 2;
  const lngKm =
    Math.abs(points[0].lng - points[1].lng) * 111 * Math.cos((midLat * Math.PI) / 180);
  return roundKm2(latKm * lngKm);
}

function roundKm2(area: number): number {
  return Math.round(area * 10) / 10;
}
