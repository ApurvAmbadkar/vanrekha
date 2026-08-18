import { describe, expect, it } from "vitest";
import { RealAnimalDetector, type ClassifierFn } from "./animal-detector";
import type { DetectionResult } from "@/lib/types";

const TIGER_TOP: { label: string; score: number }[] = [
  { label: "panthera-tigris", score: 0.2 },
  { label: "panthera-onca", score: 0.013 },
];
const LEOPARD_TOP = [
  { label: "panthera-pardus", score: 0.233 },
  { label: "panthera-tigris", score: 0.0 },
];
const DEER_TOP = [
  { label: "rusa-unicolor", score: 0.08 },
  { label: "alces-alces", score: 0.043 },
];
const UNKNOWN_TOP = [
  { label: "lepidoptera-undetermined", score: 0.09 },
  { label: "aves-undetermined", score: 0.06 },
];

function detectorReturning(topByPath: Record<string, { label: string; score: number }[]>) {
  const classify: ClassifierFn = async (input) => topByPath[String(input)] ?? [];
  return new RealAnimalDetector({ classify, log: () => {} });
}

describe("RealAnimalDetector", () => {
  it("detects a tiger from a tiger photo", async () => {
    const d = detectorReturning({ "path://tiger": TIGER_TOP });
    const result = await d.detect([
      { id: "IMG-1", path: "path://tiger", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
    ]);
    expect(result[0]).toMatchObject({ imageId: "IMG-1", species: "tiger" });
    expect(result[0].confidence).toBeCloseTo(0.2, 3);
  });

  it("maps a leopard to the non-tiger big-cat bucket", async () => {
    const d = detectorReturning({ "path://leopard": LEOPARD_TOP });
    const r = await d.detect([
      { id: "IMG-2", path: "path://leopard", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
    ]);
    expect(r[0].species).toBe("leopard");
  });

  it("maps a deer to the deer bucket", async () => {
    const d = detectorReturning({ "path://deer": DEER_TOP });
    const r = await d.detect([
      { id: "IMG-3", path: "path://deer", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
    ]);
    expect(r[0].species).toBe("deer");
  });

  it("labels unknown species as other", async () => {
    const d = detectorReturning({ "path://bug": UNKNOWN_TOP });
    const r = await d.detect([
      { id: "IMG-4", path: "path://bug", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
    ]);
    expect(r[0].species).toBe("other");
  });

  it("skips images the classifier fails on", async () => {
    const classify: ClassifierFn = async () => {
      throw new Error("boom");
    };
    const d = new RealAnimalDetector({ classify, log: () => {} });
    const r = await d.detect([
      { id: "IMG-5", path: "path://x", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
    ]);
    expect(r).toEqual([]);
  });

  it("exposes rich presence detail via detectWithPresence", async () => {
    const d = detectorReturning({ "path://tiger": TIGER_TOP });
    const r = await d.detectWithPresence([
      { id: "IMG-6", path: "path://tiger", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
    ]);
    expect(r[0].presence.verdict).toBe("tiger");
    expect(r[0].presence.top[0].label).toBe("panthera-tigris");
  });

  it("produces DetectionResult-shaped output for the pipeline contract", async () => {
    const d = detectorReturning({ "p": TIGER_TOP });
    const out: DetectionResult[] = await d.detect([
      { id: "i", path: "p", cameraId: "c", timestamp: "t" },
    ]);
    expect(out[0]).toHaveProperty("imageId");
    expect(out[0]).toHaveProperty("species");
    expect(out[0]).toHaveProperty("confidence");
  });
});
