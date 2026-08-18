import { describe, expect, it } from "vitest";
import type { Alert } from "@/lib/types";
import { buildAlertDossier } from "./alert-dossier";

function alert(partial: Partial<Alert>): Alert {
  return {
    id: "A-1",
    tigerId: "T-001",
    type: "range_shift",
    severity: "high",
    description: "test",
    timestamp: "2026-08-15T01:58:00.000Z",
    confidence: 0.93,
    status: "open",
    ...partial,
  };
}

describe("buildAlertDossier", () => {
  it("splits a range-shift alert into baseline / current / change", () => {
    const d = buildAlertDossier(
      alert({
        stationId: "CAM-26",
        evidence: [
          "41 previous observations at 12 station(s)",
          "Recent activity centroid 21.68, 79.17 vs historical 21.72, 79.28",
          "Centroid displacement: 6.7 km (core-zone threshold 2.5 km)",
          "Farthest recent sighting 6.7 km outside the historical activity area",
        ],
        trigger: {
          observed: 6.7,
          threshold: 2.5,
          unit: "km",
          label: "Range centroid displacement",
        },
      }),
      false,
    );

    expect(d.baseline.some((l) => l.includes("41 previous observations"))).toBe(true);
    expect(d.current.some((l) => l.startsWith("Recent activity centroid"))).toBe(true);
    expect(d.change[0]).toMatch(/Δ\+4\.2 km/);
    expect(d.change.some((l) => l.includes("outside the historical"))).toBe(true);
    expect(d.evidence).toEqual([]);
    expect(d.survey).toMatch(/No new camera installations/);
    expect(d.confidence).toBe(0.93);
  });

  it("flags a fresh trigger station as possible survey coverage", () => {
    const d = buildAlertDossier(alert({ stationId: "CAM-26", evidence: [] }), true);
    expect(d.survey).toMatch(/possible survey coverage/);
  });

  it("keeps the detector's own survey annotation when present", () => {
    const d = buildAlertDossier(
      alert({
        evidence: [
          "Station CAM-26 was newly activated within 14 days of this capture — likely survey coverage, not tiger movement",
        ],
      }),
      true,
    );
    expect(d.survey).toMatch(/likely survey coverage, not tiger movement/);
    expect(d.evidence).toEqual([]);
  });

  it("treats an established new-station alert as genuine (no survey flag)", () => {
    const d = buildAlertDossier(
      alert({
        type: "new_station",
        stationId: "CAM-21",
        evidence: [
          "First observation at CAM-21 (Buffer: Western Corridor)",
          "Zone: Buffer",
          "Previous stations for T-001: CAM-01, CAM-02",
          "Station CAM-21 established (first observation predates the 14-day activation window)",
        ],
      }),
      false,
    );
    expect(d.current.some((l) => l.includes("First observation at CAM-21"))).toBe(true);
    expect(d.baseline.some((l) => l.includes("Previous stations"))).toBe(true);
    expect(d.survey).toMatch(/predates the 14-day activation window/);
  });

  it("formats a prolonged-absence alert", () => {
    const d = buildAlertDossier(
      alert({
        type: "prolonged_absence",
        trigger: { observed: 6, threshold: 14, unit: "days", label: "Days since last capture" },
        evidence: [
          "Last confirmed capture: 12 Aug",
          "Days since last capture: 6",
          "Typical observation interval: 5.0 days",
          "No camera-trap detection recorded during the expected interval",
        ],
      }),
    );
    expect(d.current.some((l) => l.includes("Days since last capture: 6"))).toBe(true);
    expect(d.baseline.some((l) => l.includes("Typical observation interval"))).toBe(true);
    expect(d.change[0]).toMatch(/Δ-8 days/);
    expect(d.evidence.some((l) => l.includes("No camera-trap detection"))).toBe(true);
    expect(d.survey).toBeNull();
  });

  it("keeps non-section lines as plain evidence (village proximity)", () => {
    const d = buildAlertDossier(
      alert({
        type: "village_proximity",
        trigger: { observed: 1, threshold: 1, unit: "captures", label: "Village-adjacent captures" },
        evidence: [
          "Station CAM-26 (Village Fringe: West Settlement) is village-adjacent",
          "Zone: Village-adjacent",
          "Village-adjacent captures: 1",
          "Monitoring alert — not a prediction of conflict or attack",
        ],
      }),
    );
    expect(d.current.some((l) => l.includes("Village-adjacent captures: 1"))).toBe(true);
    expect(d.evidence.some((l) => l.includes("is village-adjacent"))).toBe(true);
    expect(d.evidence.some((l) => l.includes("not a prediction"))).toBe(true);
    expect(d.survey).toBeNull();
  });

  it("derives an unusual-movement change headline from the trigger", () => {
    const d = buildAlertDossier(
      alert({
        type: "unusual_movement",
        trigger: { observed: 6.2, threshold: 3.6, unit: "km", label: "Observed displacement" },
        evidence: [
          "Recent displacement: 6.2 km",
          "Typical displacement: 1.8 km",
          "Deviation: +244%",
          "Prototype rule: displacement ≥ 2× the typical step",
        ],
      }),
    );
    expect(d.change[0]).toMatch(/Δ\+2\.6 km/);
    expect(d.change.some((l) => l.includes("Deviation: +244%"))).toBe(true);
  });
});
