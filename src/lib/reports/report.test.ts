import { describe, expect, it } from "vitest";
import type { Alert, CameraStation, Observation, Tiger } from "@/lib/types";
import type { IntakeReport } from "@/lib/pipeline/real/intake-hygiene";
import {
  alertsCsv,
  buildForestReport,
  computeMovementDeviations,
  movementsCsv,
  reportToText,
  type ReportDeps,
  type ReportOptions,
} from "./report";

const TIGERS: Tiger[] = [
  {
    id: "T-001",
    name: "Raj",
    confidence: 0.94,
    firstSeen: "2026-01-04T00:00:00Z",
    lastSeen: "2026-08-16T04:21:00Z",
    sex: "male",
    status: "active",
  },
  {
    id: "T-002",
    name: "Maya",
    confidence: 0.97,
    firstSeen: "2026-02-10T00:00:00Z",
    lastSeen: "2026-08-15T10:00:00Z",
    sex: "female",
    status: "active",
  },
];

const STATIONS: CameraStation[] = [
  { id: "CAM-01", name: "PCH-001", latitude: 21.7, longitude: 79.28, zone: "Core", status: "active" },
  { id: "CAM-02", name: "PCH-002", latitude: 21.65, longitude: 79.3, zone: "Core", status: "active" },
  { id: "CAM-47", name: "PCH-047", latitude: 21.6, longitude: 79.17, zone: "Buffer", status: "active" },
];

function obs(
  id: string,
  tigerId: string,
  cameraId: string,
  ts: string,
  lat: number,
  lng: number,
): Observation {
  return {
    id,
    tigerId,
    cameraId,
    timestamp: ts,
    latitude: lat,
    longitude: lng,
    confidence: 0.9,
    species: "tiger",
    reviewed: true,
    reviewRequired: false,
  };
}

const INTAKE: IntakeReport = {
  filesScanned: 4_844,
  parsed: 4_842,
  unparsed: 2,
  flags: [
    {
      category: "clock_reset",
      subject: "SD-CARD-02/A.JPG",
      message: "Timestamp goes BACKWARDS from the previous capture",
      files: ["B.JPG", "A.JPG"],
    },
  ],
  counts: { naming: 2, clock_reset: 1, clock_drift: 2, sd_mixup: 1 },
};

const ALERTS: Alert[] = [
  {
    id: "AL-1",
    tigerId: "T-001",
    type: "range_shift",
    severity: "high",
    description: "Activity centroid shifted 4.2 km from baseline.",
    timestamp: "2026-08-16T06:00:00Z",
    confidence: 0.93,
    status: "open",
  },
];

function deps(
  observations: Observation[],
  pre: Observation[] = [],
  periodObservations: Observation[] = observations,
): ReportDeps {
  return {
    tigers: TIGERS,
    observations,
    periodObservations,
    prePeriodObservations: pre,
    alerts: ALERTS,
    stations: STATIONS,
    intakeReport: INTAKE,
  };
}

const ALL_INCLUDE: ReportOptions["include"] = {
  occupancy: true,
  movements: true,
  alerts: true,
  cameras: true,
  quality: true,
};

describe("computeMovementDeviations", () => {
  it("reports centroid shift and first-time stations against pre-period history", () => {
    // Raj historically around CAM-01/CAM-02; this period he's at CAM-47.
    const pre = [
      obs("A1", "T-001", "CAM-01", "2026-07-01T00:00:00Z", 21.7, 79.28),
      obs("A2", "T-001", "CAM-02", "2026-07-02T00:00:00Z", 21.65, 79.3),
    ];
    const period = [
      obs("B1", "T-001", "CAM-47", "2026-08-10T00:00:00Z", 21.6, 79.17),
      obs("B2", "T-001", "CAM-47", "2026-08-11T00:00:00Z", 21.6, 79.17),
      obs("B3", "T-001", "CAM-47", "2026-08-12T00:00:00Z", 21.6, 79.17),
    ];
    const devs = computeMovementDeviations(TIGERS, period, pre);
    const raj = devs.find((d) => d.tigerId === "T-001");
    expect(raj).toBeDefined();
    expect(raj!.centroidShiftKm).toBeGreaterThan(5);
    expect(raj!.newStations).toEqual(["CAM-47"]);
    expect(raj!.periodCaptures).toBe(3);
    expect(raj!.prePeriodCaptures).toBe(2);
  });

  it("keeps tigers with no period captures out of the register", () => {
    const devs = computeMovementDeviations(TIGERS, [], []);
    expect(devs).toHaveLength(0);
  });
});

describe("buildForestReport", () => {
  it("builds a summary with in-scope counts", () => {
    const r = buildForestReport(deps([]), {
      periodDays: 30,
      tigerId: "all",
      include: { occupancy: false, movements: false, alerts: false, cameras: false, quality: false },
    });
    const summary = r.sections.find((s) => s.id === "summary");
    expect(summary).toBeDefined();
    const observationsRow = summary!.rows.find((row) => row.label === "Observations in scope");
    expect(observationsRow?.value).toBe("0");
  });

  it("includes only the requested sections", () => {
    const r = buildForestReport(deps([]), {
      periodDays: 30,
      tigerId: "all",
      include: { occupancy: true, movements: false, alerts: false, cameras: false, quality: false },
    });
    expect(r.sections.map((s) => s.id)).toEqual(["summary", "occupancy"]);
  });

  it("scopes occupancy to one individual but keeps overlap partners", () => {
    // Raj and Maya both roam the same core block — real, spread-out hulls.
    const observations = [
      obs("B1", "T-001", "CAM-01", "2026-08-10T00:00:00Z", 21.7, 79.28),
      obs("B2", "T-001", "CAM-01", "2026-08-11T00:00:00Z", 21.72, 79.3),
      obs("B3", "T-001", "CAM-02", "2026-08-12T00:00:00Z", 21.68, 79.26),
      obs("B4", "T-001", "CAM-02", "2026-08-13T00:00:00Z", 21.66, 79.31),
      obs("B5", "T-002", "CAM-01", "2026-08-10T00:00:00Z", 21.71, 79.27),
      obs("B6", "T-002", "CAM-01", "2026-08-11T00:00:00Z", 21.69, 79.29),
      obs("B7", "T-002", "CAM-02", "2026-08-12T00:00:00Z", 21.7, 79.25),
      obs("B8", "T-002", "CAM-02", "2026-08-13T00:00:00Z", 21.73, 79.28),
    ];
    const r = buildForestReport(deps(observations, [], observations), {
      periodDays: 30,
      tigerId: "T-001",
      include: { ...ALL_INCLUDE, cameras: false, quality: false, alerts: false },
    });
    const occ = r.sections.find((s) => s.id === "occupancy");
    expect(occ!.rows).toHaveLength(1);
    expect(occ!.rows[0].label).toContain("Raj");
    // One-tiger report still surfaces territorial overlap with Maya.
    expect(occ!.lines.some((l) => l.includes("Raj × Maya"))).toBe(true);
  });

  it("includes the movement-deviation evidence lines", () => {
    const pre = [
      obs("A1", "T-001", "CAM-01", "2026-07-01T00:00:00Z", 21.7, 79.28),
    ];
    const period = [
      obs("B1", "T-001", "CAM-47", "2026-08-10T00:00:00Z", 21.6, 79.17),
      obs("B2", "T-001", "CAM-47", "2026-08-11T00:00:00Z", 21.6, 79.17),
      obs("B3", "T-001", "CAM-47", "2026-08-12T00:00:00Z", 21.6, 79.17),
    ];
    const r = buildForestReport(deps(period, pre), {
      periodDays: 30,
      tigerId: "all",
      include: { ...ALL_INCLUDE, occupancy: false, alerts: false, cameras: false, quality: false },
    });
    const mov = r.sections.find((s) => s.id === "movements");
    expect(mov!.rows[0].value).toMatch(/moved \d+\.\d km/);
    expect(mov!.lines.some((l) => l.includes("never used before"))).toBe(true);
  });

  it("lists open alerts in scope with confidence", () => {
    const r = buildForestReport(deps([]), {
      periodDays: 30,
      tigerId: "all",
      include: { ...ALL_INCLUDE, occupancy: false, movements: false, cameras: false, quality: false },
    });
    const alerts = r.sections.find((s) => s.id === "alerts");
    expect(alerts!.rows[0].label).toContain("RANGE SHIFT");
    expect(alerts!.rows[0].value).toContain("93%");
  });

  it("includes data-quality rows from the intake report", () => {
    const r = buildForestReport(deps([]), {
      periodDays: 30,
      tigerId: "all",
      include: { ...ALL_INCLUDE, occupancy: false, movements: false, alerts: false, cameras: false },
    });
    const q = r.sections.find((s) => s.id === "quality");
    expect(q!.rows.map((row) => row.label)).toContain("Timestamp anomalies");
    expect(q!.rows.find((row) => row.label === "Timestamp anomalies")?.value).toBe("1");
  });
});

describe("serializers", () => {
  it("reportToText renders every section and the cover", () => {
    const r = buildForestReport(deps([]), {
      periodDays: 7,
      tigerId: "all",
      include: ALL_INCLUDE,
    });
    const text = reportToText(r);
    expect(text).toContain("PENCH TIGER RESERVE — MONITORING INTELLIGENCE REPORT");
    expect(text).toContain("1. SUMMARY");
    expect(text).toContain("2. OCCUPANCY SUMMARY");
    expect(text).toContain("3. MOVEMENT DEVIATIONS");
    expect(text).toContain("4. ALERTS REGISTER");
    expect(text).toContain("5. CAMERA STATISTICS");
    expect(text).toContain("6. DATA QUALITY");
    expect(text).toContain("no internet required");
  });

  it("alertsCsv renders the register row", () => {
    const csv = alertsCsv(ALERTS);
    expect(csv.split("\n")[0]).toBe(
      "alert_id,type,severity,tiger_id,station_id,timestamp,status,confidence,description",
    );
    expect(csv.split("\n")[1]).toContain(
      "AL-1,range_shift,high,T-001,,2026-08-16T06:00:00Z,open,0.93",
    );
  });

  it("alertsCsv quotes descriptions containing commas", () => {
    const csv = alertsCsv([
      {
        ...ALERTS[0],
        description: "Moved, then shifted.",
      },
    ]);
    expect(csv).toContain('"Moved, then shifted."');
  });

  it("movementsCsv renders the deviation register", () => {
    const pre = [obs("A1", "T-001", "CAM-01", "2026-07-01T00:00:00Z", 21.7, 79.28)];
    const period = [obs("B1", "T-001", "CAM-47", "2026-08-10T00:00:00Z", 21.6, 79.17)];
    const devs = computeMovementDeviations(TIGERS, period, pre);
    const csv = movementsCsv(devs);
    expect(csv.split("\n")[0]).toBe(
      "tiger_id,name,period_captures,pre_period_captures,centroid_shift_km,new_stations,activity_radius_km",
    );
    expect(csv).toContain("T-001,Raj,1,1,");
  });
});
