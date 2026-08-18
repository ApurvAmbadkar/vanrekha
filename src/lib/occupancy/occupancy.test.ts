import { describe, expect, it } from "vitest";
import {
  clipConvexPolygon,
  computeOccupancy,
  computeRangeOverlaps,
  occupancyCsv,
  occupancyGeoJson,
  overlapCsv,
  regenerateOccupancy,
  type TigerOccupancy,
} from "./occupancy";
import { convexHull, estimateHomeRangeKm2, polygonAreaKm2 } from "@/lib/utils/geo";
import type { Observation, Tiger } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Geometry: hull + area                                               */
/* ------------------------------------------------------------------ */

const TIGERS: Tiger[] = [
  {
    id: "T-001",
    name: "Raj",
    confidence: 0.9,
    firstSeen: "2026-08-01T00:00:00Z",
    lastSeen: "2026-08-16T00:00:00Z",
    sex: "male",
    status: "active",
  },
  {
    id: "T-002",
    name: "Maya",
    confidence: 0.9,
    firstSeen: "2026-08-01T00:00:00Z",
    lastSeen: "2026-08-16T00:00:00Z",
    sex: "female",
    status: "active",
  },
];

function obs(tigerId: string, lat: number, lng: number, timestamp = "2026-08-10T00:00:00Z"): Observation {
  return {
    id: `${tigerId}-${lat}-${lng}`,
    tigerId,
    cameraId: `CAM-${lat}`,
    timestamp,
    latitude: lat,
    longitude: lng,
    confidence: 0.9,
    species: "tiger",
    reviewed: false,
    reviewRequired: false,
  };
}

describe("convexHull / polygonAreaKm2 / estimateHomeRangeKm2", () => {
  it("returns no hull for fewer than 3 distinct points", () => {
    expect(convexHull([{ lat: 0, lng: 0 }])).toEqual([]);
    expect(convexHull([
      { lat: 0, lng: 0 },
      { lat: 1, lng: 1 },
    ])).toEqual([]);
  });

  it("builds the CCW hull of a square", () => {
    const hull = convexHull([
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
      { lat: 1, lng: 0 },
      { lat: 1, lng: 1 },
    ]);
    expect(hull).toHaveLength(4);
    // CCW order (shoelace positive).
    const area = polygonAreaKm2(hull);
    expect(area).toBeGreaterThan(0);
  });

  it("area of a 1°×1° box at the equator ≈ 111×111 km²", () => {
    const hull = convexHull([
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
      { lat: 1, lng: 0 },
      { lat: 1, lng: 1 },
    ]);
    const area = polygonAreaKm2(hull);
    expect(area).toBeGreaterThan(12_000);
    expect(area).toBeLessThan(12_400);
  });

  it("estimateHomeRangeKm2 uses the MCP when possible and bbox for 2 points", () => {
    // 2 points: bbox fallback (a line has no polygon area).
    expect(estimateHomeRangeKm2([
      { lat: 0, lng: 0 },
      { lat: 1, lng: 0.001 },
    ])).toBeGreaterThan(0);
    // 3 collinear points are a degenerate line — honestly zero area.
    expect(estimateHomeRangeKm2([
      { lat: 0, lng: 0 },
      { lat: 0.5, lng: 0 },
      { lat: 1, lng: 0 },
    ])).toBe(0);
    expect(estimateHomeRangeKm2([{ lat: 0, lng: 0 }])).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Occupancy grouping                                                  */
/* ------------------------------------------------------------------ */

describe("computeOccupancy", () => {
  it("groups captures per tiger with centroid, hull, area, period and stations", () => {
    const observations = [
      obs("T-001", 21.9, 79.1, "2026-08-01T00:00:00Z"),
      obs("T-001", 21.91, 79.11, "2026-08-02T00:00:00Z"),
      obs("T-001", 21.89, 79.09, "2026-08-03T00:00:00Z"),
      obs("T-001", 21.95, 79.05, "2026-08-04T00:00:00Z"), // off the A/B/C line → real hull
      obs("T-002", 22.5, 80.0, "2026-08-01T00:00:00Z"),
      // duplicate location: deduplicated, not double-counted in hull
      obs("T-001", 21.9, 79.1, "2026-08-05T00:00:00Z"),
      // non-tiger observation must be ignored
      { ...obs("T-001", 21.95, 79.05), species: "leopard" as const },
    ];
    const occ = computeOccupancy(observations, TIGERS);
    const raj = occ.find((o) => o.tigerId === "T-001")!;
    const maya = occ.find((o) => o.tigerId === "T-002")!;

    expect(occ).toHaveLength(2);
    expect(raj.captureCount).toBe(5); // 4 unique + 1 duplicate
    expect(raj.captures).toHaveLength(4); // deduplicated
    expect(raj.stations).toHaveLength(4);
    expect(raj.centroid?.lat).toBeCloseTo((21.9 + 21.91 + 21.89 + 21.95) / 4, 6);
    expect(raj.hull).toHaveLength(3); // A, C, D — B sits on the A–D edge
    expect(raj.areaKm2).toBeGreaterThan(0);
    expect(raj.firstSeen).toBe("2026-08-01T00:00:00Z");
    expect(raj.lastSeen).toBe("2026-08-05T00:00:00Z");

    // A single capture has no hull → no area, but is still reported.
    expect(maya.areaKm2).toBeNull();
    expect(maya.hull).toBeNull();
    expect(maya.captureCount).toBe(1);
  });

  it("skips tigers with no observations", () => {
    const occ = computeOccupancy([], TIGERS);
    expect(occ).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Overlap                                                             */
/* ------------------------------------------------------------------ */

describe("clipConvexPolygon / computeRangeOverlaps", () => {
  const square = (minLat: number, minLng: number, size: number) =>
    convexHull([
      { lat: minLat, lng: minLng },
      { lat: minLat, lng: minLng + size },
      { lat: minLat + size, lng: minLng },
      { lat: minLat + size, lng: minLng + size },
    ]);

  function occFor(id: string, hull: ReturnType<typeof square>): TigerOccupancy {
    return {
      tigerId: id,
      name: id,
      captures: hull,
      captureCount: hull.length,
      stations: ["CAM-1"],
      centroid: { lat: 0, lng: 0 },
      hull,
      areaKm2: polygonAreaKm2(hull),
      firstSeen: "2026-08-01T00:00:00Z",
      lastSeen: "2026-08-16T00:00:00Z",
    };
  }

  it("computes the intersection of two overlapping squares", () => {
    const a = square(0, 0, 1);
    const b = square(0.5, 0, 1); // shifted 0.5° north → 0.5° × 1° overlap
    const clip = clipConvexPolygon(a, b);
    expect(clip.length).toBeGreaterThanOrEqual(3);
    const overlapArea = polygonAreaKm2(clip);
    const expected = polygonAreaKm2(
      convexHull([
        { lat: 0.5, lng: 0 },
        { lat: 0.5, lng: 1 },
        { lat: 1, lng: 0 },
        { lat: 1, lng: 1 },
      ]),
    );
    // Allow projection rounding at the shared mean latitude.
    expect(overlapArea / expected).toBeGreaterThan(0.99);
    expect(overlapArea / expected).toBeLessThan(1.01);
  });

  it("reports no overlap for disjoint ranges", () => {
    const a = occFor("T-001", square(0, 0, 1));
    const b = occFor("T-002", square(5, 5, 1));
    expect(computeRangeOverlaps([a, b])).toHaveLength(0);
  });

  it("reports overlap with shared area and fractions", () => {
    const a = occFor("T-001", square(0, 0, 1));
    const b = occFor("T-002", square(0.5, 0, 1));
    const overlaps = computeRangeOverlaps([a, b]);
    expect(overlaps).toHaveLength(1);
    const ov = overlaps[0];
    expect(ov.tigerA).toBe("T-001");
    expect(ov.tigerB).toBe("T-002");
    expect(ov.areaKm2).toBeGreaterThan(0);
    // The shared band [0.5..1]×[0..1] is half of A and half of B.
    expect(ov.fractionOfA).toBeCloseTo(0.5, 1);
    expect(ov.fractionOfB).toBeCloseTo(0.5, 1);
    expect(ov.polygon.length).toBeGreaterThanOrEqual(3);
  });

  it("ignores tigers without a hull (single captures)", () => {
    const a = occFor("T-001", square(0, 0, 1));
    const lonely: TigerOccupancy = {
      ...occFor("T-002", []),
      hull: null,
      areaKm2: null,
    };
    expect(computeRangeOverlaps([a, lonely])).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Regeneration + exports                                              */
/* ------------------------------------------------------------------ */

describe("regenerateOccupancy + exports", () => {
  const observations = [
    obs("T-001", 21.9, 79.1),
    obs("T-001", 21.91, 79.11),
    obs("T-001", 21.89, 79.09),
    obs("T-001", 21.905, 79.1),
    obs("T-002", 22.5, 80.0),
    obs("T-002", 22.51, 80.01),
    obs("T-002", 22.49, 79.99),
    obs("T-002", 22.5, 80.005),
  ];

  it("is deterministic — regenerating from the same observations is identical", () => {
    const a = regenerateOccupancy(observations, TIGERS);
    const b = regenerateOccupancy(observations, TIGERS);
    expect(a.tigers).toEqual(b.tigers);
    expect(a.overlaps).toEqual(b.overlaps);
  });

  it("CSV export has a header row per tiger and per overlap", () => {
    const report = regenerateOccupancy(observations, TIGERS);
    const csv = occupancyCsv(report);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("tiger_id");
    expect(lines).toHaveLength(1 + report.tigers.length);
    const overlapLines = overlapCsv(report).trim().split("\n");
    expect(overlapLines[0]).toContain("overlap_area_km2");
  });

  it("GeoJSON export contains home ranges, captures and overlaps", () => {
    const report = regenerateOccupancy(observations, TIGERS);
    const geojson = JSON.parse(occupancyGeoJson(report)) as {
      features: Array<{ geometry: { type: string }; properties: { kind?: string } }>;
    };
    const kinds = geojson.features.map((f) => f.properties.kind);
    expect(kinds).toContain("home_range");
    expect(kinds).toContain("capture");
    const hasRangeFeature = geojson.features.some(
      (f) => f.properties.kind === "home_range" && f.geometry.type === "Polygon",
    );
    expect(hasRangeFeature).toBe(true);
  });
});


