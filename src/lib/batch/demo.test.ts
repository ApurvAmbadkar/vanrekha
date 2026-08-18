import { describe, expect, it } from "vitest";
import {
  DEMO_CANDIDATES_REJECTED,
  DEMO_IMAGES_ACCEPTED,
  DEMO_TOTALS,
  runDemoBatch,
} from "./demo";
import type { BatchRunResult } from "./types";

const STATIONS = [
  { id: "CAM-01", name: "Sal Ridge Trail", zone: "Core" },
  { id: "CAM-02", name: "River Bend North", zone: "Core" },
  { id: "CAM-17", name: "Buffer: North Corridor", zone: "Buffer" },
  { id: "CAM-26", name: "Village Fringe: West Settlement", zone: "Village-adjacent" },
  { id: "CAM-30", name: "Village Fringe: East Settlement", zone: "Village-adjacent" },
];
const TIGERS = ["T-001", "T-002", "T-003", "T-004", "T-005", "T-006"];

function run(): BatchRunResult {
  return runDemoBatch({ stations: STATIONS, tigers: TIGERS });
}

describe("runDemoBatch (deterministic demo)", () => {
  it("is deterministic — two runs produce identical results", () => {
    const a = run();
    const b = run();
    expect(a).toEqual(b);
    expect(a.summary).toEqual(b.summary);
    expect(a.detections.length).toBe(b.detections.length);
    expect(a.detections[0]).toEqual(b.detections[0]);
  });

  it("rejects an empty dataset (no stations / no tigers)", () => {
    expect(() => runDemoBatch({ stations: [], tigers: TIGERS })).toThrow(/stations/);
    expect(() => runDemoBatch({ stations: STATIONS, tigers: [] })).toThrow(/tigers/);
  });

  it("produces logically consistent summary numbers", () => {
    const s = run().summary;
    expect(s.imagesProcessed).toBe(DEMO_TOTALS.imagesProcessed);
    expect(s.imagesFiltered).toBe(DEMO_TOTALS.imagesFiltered);
    expect(s.imagesAccepted).toBe(DEMO_IMAGES_ACCEPTED);
    expect(s.imagesFiltered + s.imagesAccepted).toBe(s.imagesProcessed);

    expect(s.tigerCandidates).toBe(DEMO_TOTALS.tigerCandidates);
    expect(s.candidatesRejected).toBe(DEMO_CANDIDATES_REJECTED);
    expect(s.candidatesRejected + s.verifiedTigers).toBe(s.tigerCandidates);

    expect(s.verifiedTigers).toBe(DEMO_TOTALS.verifiedTigers);
    expect(s.knownMatches).toBe(DEMO_TOTALS.knownMatches);
    expect(s.possibleMatches).toBe(DEMO_TOTALS.possibleMatches);
    expect(s.unknownIndividuals).toBe(DEMO_TOTALS.unknownIndividuals);
    expect(s.knownMatches + s.possibleMatches + s.unknownIndividuals).toBe(
      s.verifiedTigers,
    );

    expect(s.reviewRequired).toBe(s.possibleMatches + s.unknownIndividuals);
    expect(s.alerts).toBe(DEMO_TOTALS.alerts);
    expect(s.successes + s.failures).toBe(s.imagesProcessed);
    expect(s.failures).toBe(1);
  });

  it("generates one detection row per verified tiger", () => {
    const { detections } = run();
    const verified = detections.filter((d) => d.status !== "rejected");
    expect(verified.length).toBe(DEMO_TOTALS.verifiedTigers);
    const rejected = detections.filter((d) => d.status === "rejected");
    expect(rejected.length).toBe(DEMO_CANDIDATES_REJECTED);
  });

  it("supports multiple tigers in one image, each with its own confidence", () => {
    const { detections } = run();
    const verified = detections.filter((d) => d.status !== "rejected");
    const byImage = new Map<string, typeof verified>();
    for (const d of verified) {
      const rows = byImage.get(d.imageId) ?? [];
      rows.push(d);
      byImage.set(d.imageId, rows);
    }
    const doubleFrames = [...byImage.values()].filter((rows) => rows.length === 2);
    expect(doubleFrames.length).toBeGreaterThanOrEqual(30);
    for (const rows of doubleFrames) {
      expect(rows[0].index).toBe(1);
      expect(rows[1].index).toBe(2);
      // Per-detection confidence, never a single global value.
      expect(rows[0].yoloConfidence).not.toBe(rows[1].yoloConfidence);
    }
  });

  it("covers known, possible and unknown individuals", () => {
    const { detections } = run();
    const verified = detections.filter((d) => d.status !== "rejected");
    expect(verified.some((d) => d.status === "confident" && d.tigerId)).toBe(true);
    expect(verified.some((d) => d.status === "possible" && d.tigerId)).toBe(true);
    expect(verified.some((d) => d.status === "unknown" && d.tigerId === null)).toBe(true);
    // Unknown individuals are never auto-assigned.
    for (const d of verified.filter((x) => x.status === "unknown")) {
      expect(d.tigerId).toBeNull();
    }
  });

  it("marks results as simulated and reports the deterministic failure", () => {
    const result = run();
    expect(result.simulated).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toMatch(/corrupted/i);
    expect(result.detections.every((d) => d.timestamp.length > 0)).toBe(true);
  });
});
