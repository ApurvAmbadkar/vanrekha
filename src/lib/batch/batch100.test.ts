import { describe, expect, it } from "vitest";
import {
  BATCH100_TOTALS,
  buildBatch100Frames,
  runDemoBatch100,
} from "./batch100";

const STATIONS = [
  { id: "CAM-01", name: "Sal Ridge Trail" },
  { id: "CAM-17", name: "Buffer: North Corridor" },
  { id: "CAM-26", name: "Village Fringe: West Settlement" },
];

const TIGERS = ["T-001", "T-002", "T-003", "T-004", "T-005", "T-006"];

describe("runDemoBatch100 (deterministic 100-frame demo)", () => {
  it("produces exactly 100 frames with the documented composition", () => {
    const frames = buildBatch100Frames({ stations: STATIONS, tigers: TIGERS });
    expect(frames).toHaveLength(100);
    expect(frames.filter((f) => f.kind === "blank")).toHaveLength(BATCH100_TOTALS.blank);
    expect(frames.filter((f) => f.kind === "tiger")).toHaveLength(12);
    expect(frames.filter((f) => f.kind === "wildlife")).toHaveLength(3);
    // Frame ids cover the whole batch.
    expect(new Set(frames.map((f) => f.frame)).size).toBe(100);
  });

  it("is deterministic — identical results on every call", () => {
    const a = runDemoBatch100({ stations: STATIONS, tigers: TIGERS });
    const b = runDemoBatch100({ stations: STATIONS, tigers: TIGERS });
    expect(a.detections).toEqual(b.detections);
    expect(a.summary).toEqual(b.summary);
    expect(a.batchId).toBe("BATCH-100");
  });

  it("only non-blank frames carry photos, and every one is a /frames URL", () => {
    const frames = buildBatch100Frames({ stations: STATIONS, tigers: TIGERS });
    for (const f of frames) {
      if (f.kind === "blank") expect(f.photo).toBeNull();
      else expect(f.photo).toMatch(/^\/frames\/[a-z0-9-]+\.jpg$/);
    }
  });

  it("summarises the run honestly and consistently", () => {
    const result = runDemoBatch100({ stations: STATIONS, tigers: TIGERS });
    const s = result.summary;
    expect(s.imagesProcessed).toBe(100);
    expect(s.imagesFiltered).toBe(BATCH100_TOTALS.blank);
    expect(s.imagesAccepted).toBe(15);
    expect(s.verifiedTigers).toBe(12);
    expect(s.candidatesRejected).toBe(3);
    expect(s.reviewRequired).toBe(15);
    expect(s.alerts).toBe(2);
    expect(s.failures).toBe(0);
    // 12 tiger + 3 wildlife rows, each with a thumbnail.
    expect(result.detections).toHaveLength(15);
    expect(result.detections.every((d) => d.thumbnail)).toBe(true);
    expect(result.detections.filter((d) => d.status === "confident")).toHaveLength(8);
    expect(result.detections.filter((d) => d.tigerId === null && !d.species)).toHaveLength(2);
    expect(result.detections.filter((d) => d.species)).toHaveLength(3);
    expect(result.simulated).toBe(true);
  });

  it("validates its inputs", () => {
    expect(() => buildBatch100Frames({ stations: [], tigers: TIGERS })).toThrow(/stations/);
    expect(() => buildBatch100Frames({ stations: STATIONS, tigers: [] })).toThrow(/tigers/);
  });
});
