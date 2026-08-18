import { describe, expect, it } from "vitest";
import type { Alert } from "@/lib/types";
import { filterAlerts, sortAlerts } from "./alert-ui";

function alert(overrides: Partial<Alert> = {}): Alert {
  return {
    id: "ALR-1",
    tigerId: "T-001",
    type: "range_shift",
    severity: "medium",
    description: "test",
    timestamp: "2026-08-15T00:00:00Z",
    confidence: 0.9,
    status: "open",
    ...overrides,
  };
}

const sample: Alert[] = [
  alert({
    id: "a1",
    severity: "critical",
    type: "village_proximity",
    timestamp: "2026-08-15T00:00:00Z",
    tigerId: "T-001",
    stationId: "CAM-26",
  }),
  alert({
    id: "a2",
    severity: "low",
    type: "new_station",
    timestamp: "2026-08-16T00:00:00Z",
    tigerId: "T-002",
    status: "acknowledged",
  }),
  alert({
    id: "a3",
    severity: "high",
    type: "range_shift",
    timestamp: "2026-08-14T00:00:00Z",
    tigerId: "T-001",
  }),
];

describe("sortAlerts", () => {
  it("sorts by severity (critical → low) then newest first", () => {
    const sorted = sortAlerts(sample).map((a) => a.id);
    expect(sorted).toEqual(["a1", "a3", "a2"]); // critical, high, low
  });

  it("keeps newest first within the same severity", () => {
    const same = [
      alert({ id: "old", severity: "medium", timestamp: "2026-08-10T00:00:00Z" }),
      alert({ id: "new", severity: "medium", timestamp: "2026-08-15T00:00:00Z" }),
    ];
    expect(sortAlerts(same).map((a) => a.id)).toEqual(["new", "old"]);
  });

  it("does not mutate the input", () => {
    const copy = [...sample];
    sortAlerts(sample);
    expect(sample).toEqual(copy);
  });
});

describe("filterAlerts", () => {
  it("filters by severity", () => {
    expect(filterAlerts(sample, { severity: "critical" })).toHaveLength(1);
    expect(filterAlerts(sample, { severity: "low" })[0].id).toBe("a2");
  });

  it("filters by type", () => {
    expect(filterAlerts(sample, { type: "new_station" }).map((a) => a.id)).toEqual([
      "a2",
    ]);
  });

  it("filters by status", () => {
    expect(filterAlerts(sample, { status: "acknowledged" }).map((a) => a.id)).toEqual([
      "a2",
    ]);
  });

  it("filters by tiger and station", () => {
    expect(filterAlerts(sample, { tigerId: "T-001" }).map((a) => a.id)).toEqual([
      "a1",
      "a3",
    ]);
    expect(
      filterAlerts(sample, { stationId: "CAM-26" }).map((a) => a.id),
    ).toEqual(["a1"]);
  });

  it("filters by date (from, inclusive)", () => {
    expect(
      filterAlerts(sample, { from: "2026-08-15" }).map((a) => a.id),
    ).toEqual(["a1", "a2"]);
    expect(filterAlerts(sample, { from: "2026-08-17" })).toHaveLength(0);
  });

  it("returns everything when all filters are 'all'", () => {
    expect(
      filterAlerts(sample, {
        severity: "all",
        type: "all",
        status: "all",
        tigerId: "all",
        stationId: "all",
      }),
    ).toHaveLength(3);
  });
});
