import { describe, expect, it } from "vitest";
import { RealTigerEmbeddingModel, type ImageEmbedder } from "./tiger-embedding-model";
import type { CameraImage, DetectionResult } from "@/lib/types";

/** Fixed unit vectors for deterministic decisions. */
const E1 = [1, 0, 0];
const E2 = [0, 1, 0];
// cosine ≈0.666 with E1 (review band: 0.55–0.72) and ≈0.205 with E2.
const MID = [0.65, 0.2, 0.7];

const images: CameraImage[] = [
  { id: "IMG-1", path: "mock://same", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
  { id: "IMG-2", path: "mock://review", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
  { id: "IMG-3", path: "mock://new", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
  { id: "IMG-4", path: "mock://broken", cameraId: "CAM-1", timestamp: "2026-08-16T00:00:00Z" },
];

const detections: DetectionResult[] = [
  { imageId: "IMG-1", species: "tiger", confidence: 0.9 },
  { imageId: "IMG-2", species: "tiger", confidence: 0.9 },
  { imageId: "IMG-3", species: "tiger", confidence: 0.9 },
  { imageId: "IMG-4", species: "tiger", confidence: 0.9 },
  { imageId: "IMG-1", species: "deer", confidence: 0.8 }, // must be ignored
];

function fakeEmbedder(): ImageEmbedder {
  return async (input: string | Buffer) => {
    const path = String(input);
    if (path.includes("same")) return { vector: E1, dim: 3 };
    if (path.includes("review")) return { vector: MID, dim: 3 };
    if (path.includes("broken")) throw new Error("decode failed");
    return { vector: [0, 0, 1], dim: 3 }; // orthogonal → new individual
  };
}

describe("RealTigerEmbeddingModel", () => {
  it("matches, reviews, flags new individuals, and skips unloadable images", async () => {
    const model = new RealTigerEmbeddingModel({
      gallery: new Map([
        ["T-001", E1],
        ["T-002", E2],
      ]),
      embedder: fakeEmbedder(),
      log: () => {},
    });

    const results = await model.identify(images, detections);

    expect(results).toHaveLength(3); // IMG-4 skipped, deer ignored

    const byImage = Object.fromEntries(results.map((r) => [r.imageId, r]));

    expect(byImage["IMG-1"].tigerId).toBe("T-001");
    expect(byImage["IMG-1"].confidence).toBe(1);
    expect(byImage["IMG-1"].reviewRequired).toBe(false);
    expect(byImage["IMG-1"].embedding).toEqual(E1);

    expect(byImage["IMG-2"].tigerId).toBe("T-001");
    expect(byImage["IMG-2"].reviewRequired).toBe(true);
    expect(byImage["IMG-2"].confidence).toBeCloseTo(0.666, 2);

    expect(byImage["IMG-3"].tigerId).toBeNull();
    expect(byImage["IMG-3"].reviewRequired).toBe(false);
  });

  it("reports gallery size", () => {
    const model = new RealTigerEmbeddingModel({
      gallery: new Map([
        ["T-001", E1],
        ["T-002", E2],
      ]),
      embedder: fakeEmbedder(),
      log: () => {},
    });
    expect(model.gallerySize).toBe(2);
  });

  const STRIPED = async () => ({
    present: true,
    score: 0.8,
    density: 0.8,
    coverage: 0.3,
    regularity: 0.5,
    flankBox: { x: 0, y: 0, width: 1, height: 1 },
    signature: [],
  });

  it("auto-enrolls a confident new individual with the next free ID", async () => {
    const model = new RealTigerEmbeddingModel({
      gallery: new Map([
        ["T-001", E1],
        ["T-002", E2],
      ]),
      embedder: fakeEmbedder(),
      stripe: STRIPED,
      autoEnroll: true,
      log: () => {},
    });

    const results = await model.identify(images, detections);
    const byImage = Object.fromEntries(results.map((r) => [r.imageId, r]));

    // IMG-3 embeds orthogonal → unknown + clear stripe → enrolled T-003.
    expect(byImage["IMG-3"].tigerId).toBeNull();
    expect(byImage["IMG-3"].newTigerId).toBe("T-003");
    expect(model.gallerySize).toBe(3);
    // IMG-1 confident → reference strengthened, no new ID created.
    expect(byImage["IMG-1"].newTigerId).toBeUndefined();
    expect(byImage["IMG-1"].tigerId).toBe("T-001");
  });

  it("never grows the gallery on ambiguous matches", async () => {
    const model = new RealTigerEmbeddingModel({
      gallery: new Map([
        ["T-001", E1],
        ["T-002", E2],
      ]),
      embedder: fakeEmbedder(),
      stripe: STRIPED,
      autoEnroll: true,
      log: () => {},
    });

    const ambiguousImages = images.filter((i) => i.id === "IMG-2");
    const ambiguousDetections = detections.filter((d) => d.imageId === "IMG-2");
    await model.identify(ambiguousImages, ambiguousDetections);

    // Possible match → deferred to human review, gallery unchanged.
    expect(model.gallerySize).toBe(2);
  });

  it("persists the grown gallery through the store", async () => {
    let saved: unknown = null;
    const persist = {
      load: async () => [],
      listIds: async () => [],
      save: async (gallery: unknown) => {
        saved = gallery;
      },
    };
    const model = new RealTigerEmbeddingModel({
      gallery: new Map([
        ["T-001", E1],
        ["T-002", E2],
      ]),
      embedder: fakeEmbedder(),
      stripe: STRIPED,
      autoEnroll: true,
      persist,
      log: () => {},
    });

    await model.identify(images, detections);
    const entries = saved as Array<{ tigerId: string }>;
    expect(entries).toHaveLength(3);
    expect(entries.map((e) => e.tigerId).sort()).toEqual(["T-001", "T-002", "T-003"]);
  });
});
