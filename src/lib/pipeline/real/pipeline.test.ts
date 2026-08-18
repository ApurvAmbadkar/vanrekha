import { describe, expect, it } from "vitest";
import type { Observation } from "@/lib/types";
import {
  bestIdentification,
  buildObservation,
  classifyIdentification,
  deriveFinalReviewState,
  findDuplicateObservation,
  identifyPerDetection,
  planDetections,
  type DetectionCandidate,
} from "./pipeline";

const thresholds = { match: 0.8, review: 0.6 };

function candidate(over: Partial<DetectionCandidate> = {}): DetectionCandidate {
  return {
    bbox: { x1: 10, y1: 20, x2: 110, y2: 160 },
    confidence: 0.87,
    verification: {
      status: "tiger",
      confidence: 0.325,
      topLabel: "panthera-tigris",
      topScore: 0.325,
    },
    crop: "data:image/jpeg;base64,AAA",
    ...over,
  };
}

describe("classifyIdentification", () => {
  it("returns a CONFIDENT MATCH at or above 0.80", () => {
    const id = classifyIdentification({
      thresholds,
      ranked: [
        { tigerId: "T-001", similarity: 0.86 },
        { tigerId: "T-007", similarity: 0.64 },
      ],
    });
    expect(id.status).toBe("confident");
    expect(id.bestMatch).toBe("T-001");
    expect(id.similarity).toBe(0.86);
  });

  it("returns a POSSIBLE MATCH in the 0.60–0.79 band", () => {
    const id = classifyIdentification({
      thresholds,
      ranked: [{ tigerId: "T-003", similarity: 0.67 }],
    });
    expect(id.status).toBe("possible");
    expect(id.bestMatch).toBe("T-003");
    expect(id.similarity).toBe(0.67);
    expect(id.note).toMatch(/verification recommended/i);
  });

  it("returns UNKNOWN below 0.60", () => {
    const id = classifyIdentification({
      thresholds,
      ranked: [{ tigerId: "T-003", similarity: 0.41 }],
    });
    expect(id.status).toBe("unknown");
    expect(id.bestMatch).toBeNull();
    expect(id.similarity).toBe(0.41);
  });

  it("returns UNAVAILABLE for an empty gallery", () => {
    const id = classifyIdentification({ thresholds, ranked: [] });
    expect(id.status).toBe("unavailable");
    expect(id.bestMatch).toBeNull();
    expect(id.note).toMatch(/gallery is empty/i);
  });

  it("keeps the full candidate ranking for display", () => {
    const id = classifyIdentification({
      thresholds,
      ranked: [
        { tigerId: "T-001", similarity: 0.86 },
        { tigerId: "T-007", similarity: 0.64 },
        { tigerId: "T-003", similarity: 0.58 },
      ],
    });
    expect(id.candidates).toHaveLength(3);
    expect(id.candidates[0].tigerId).toBe("T-001");
  });
});

describe("deriveFinalReviewState", () => {
  it("short-circuits to quality_filtered when the image failed the gate", () => {
    expect(
      deriveFinalReviewState({
        qualityUsable: false,
        verifiedTigers: [candidate()],
        identification: null,
      }),
    ).toBe("quality_filtered");
  });

  it("reports no_tiger when nothing was verified", () => {
    expect(
      deriveFinalReviewState({
        qualityUsable: true,
        verifiedTigers: [],
        identification: null,
      }),
    ).toBe("no_tiger");
  });

  it("needs human review when no identification ran (e.g. embedder down)", () => {
    expect(
      deriveFinalReviewState({
        qualityUsable: true,
        verifiedTigers: [candidate()],
        identification: null,
      }),
    ).toBe("review");
  });

  it("is confident only when the identification is confident", () => {
    expect(
      deriveFinalReviewState({
        qualityUsable: true,
        verifiedTigers: [candidate()],
        identification: {
          bestMatch: "T-001",
          similarity: 0.86,
          candidates: [],
          status: "confident",
        },
      }),
    ).toBe("confident");
  });

  it("routes possible and unknown identifications to review", () => {
    for (const status of ["possible", "unknown", "unavailable"] as const) {
      expect(
        deriveFinalReviewState({
          qualityUsable: true,
          verifiedTigers: [candidate()],
          identification: {
            bestMatch: status === "possible" ? "T-001" : null,
            similarity: 0.6,
            candidates: [],
            status,
          },
        }),
      ).toBe("review");
    }
  });

  it("keeps per-box confidences distinct across multiple tigers", () => {
    const two = [candidate({ confidence: 0.87 }), candidate({ confidence: 0.51 })];
    expect(two[0].confidence).toBe(0.87);
    expect(two[1].confidence).toBe(0.51);
    expect(
      deriveFinalReviewState({
        qualityUsable: true,
        verifiedTigers: two,
        identification: {
          bestMatch: "T-001",
          similarity: 0.86,
          candidates: [],
          status: "confident",
        },
      }),
    ).toBe("confident");
  });
});

describe("identifyPerDetection", () => {
  const rank = (table: Record<string, Array<{ tigerId: string; similarity: number }>>) =>
    (crop: string) => table[crop] ?? [];

  it("identifies a single tiger", () => {
    const ids = identifyPerDetection(
      [{ crop: "crop-A", confidence: 0.87 }],
      rank({ "crop-A": [{ tigerId: "T-001", similarity: 0.86 }] }),
      thresholds,
    );
    expect(ids).toHaveLength(1);
    expect(ids[0].bestMatch).toBe("T-001");
    expect(ids[0].status).toBe("confident");
  });

  it("identifies two tigers independently with their own similarity", () => {
    const ids = identifyPerDetection(
      [
        { crop: "crop-A", confidence: 0.87 },
        { crop: "crop-B", confidence: 0.63 },
      ],
      rank({
        "crop-A": [{ tigerId: "T-001", similarity: 0.86 }],
        "crop-B": [{ tigerId: "T-003", similarity: 0.72 }],
      }),
      thresholds,
    );
    expect(ids).toHaveLength(2);
    expect(ids[0].bestMatch).toBe("T-001");
    expect(ids[0].similarity).toBe(0.86);
    expect(ids[1].bestMatch).toBe("T-003");
    expect(ids[1].similarity).toBe(0.72);
  });

  it("handles three tigers with mixed outcomes", () => {
    const ids = identifyPerDetection(
      [
        { crop: "crop-A", confidence: 0.87 },
        { crop: "crop-B", confidence: 0.63 },
        { crop: "crop-C", confidence: 0.51 },
      ],
      rank({
        "crop-A": [{ tigerId: "T-001", similarity: 0.86 }],
        "crop-B": [{ tigerId: "T-003", similarity: 0.72 }],
        "crop-C": [{ tigerId: "T-005", similarity: 0.48 }],
      }),
      thresholds,
    );
    expect(ids.map((i) => i.status)).toEqual(["confident", "possible", "unknown"]);
    expect(ids[2].bestMatch).toBeNull(); // unknown → never auto-assigned
  });

  it("keeps one known and one unknown distinct", () => {
    const ids = identifyPerDetection(
      [
        { crop: "crop-A", confidence: 0.9 },
        { crop: "crop-B", confidence: 0.55 },
      ],
      rank({
        "crop-A": [{ tigerId: "T-002", similarity: 0.91 }],
        "crop-B": [{ tigerId: "T-002", similarity: 0.52 }],
      }),
      thresholds,
    );
    expect(ids[0].status).toBe("confident");
    expect(ids[1].status).toBe("unknown");
    expect(ids[1].bestMatch).toBeNull();
  });

  it("does not collapse multiple known tigers into one global best", () => {
    const ids = identifyPerDetection(
      [
        { crop: "crop-A", confidence: 0.9 },
        { crop: "crop-B", confidence: 0.8 },
      ],
      rank({
        "crop-A": [{ tigerId: "T-001", similarity: 0.86 }],
        "crop-B": [{ tigerId: "T-007", similarity: 0.83 }],
      }),
      thresholds,
    );
    expect(ids.map((i) => i.bestMatch)).toEqual(["T-001", "T-007"]);
  });

  it("bestIdentification returns the highest-similarity result for the banner", () => {
    const ids = identifyPerDetection(
      [
        { crop: "crop-A", confidence: 0.87 },
        { crop: "crop-B", confidence: 0.63 },
      ],
      rank({
        "crop-A": [{ tigerId: "T-001", similarity: 0.86 }],
        "crop-B": [{ tigerId: "T-003", similarity: 0.72 }],
      }),
      thresholds,
    );
    expect(bestIdentification(ids)?.bestMatch).toBe("T-001");
    expect(bestIdentification([])).toBeNull();
  });
});

describe("planDetections", () => {
  const base = {
    cameraId: "CAM-017",
    latitude: 21.72,
    longitude: 79.3,
    timestamp: "2026-08-01T10:00:00.000Z",
    imageRef: "trap-0421.jpg",
  };
  const identification = (bestMatch: string | null, similarity: number, status: "confident" | "possible" | "unknown") => ({
    bestMatch,
    similarity,
    candidates: [],
    status,
  });

  it("creates one observation draft per detection in the image", () => {
    const drafts = planDetections({
      ...base,
      detections: [
        {
          detectionId: "det-1",
          tigerId: "T-001",
          tigerScore: 0.87,
          identification: identification("T-001", 0.86, "confident"),
        },
        {
          detectionId: "det-2",
          tigerId: "T-003",
          tigerScore: 0.63,
          identification: identification("T-003", 0.72, "possible"),
        },
        {
          detectionId: "det-3",
          tigerId: null,
          tigerScore: 0.51,
          identification: identification(null, 0.48, "unknown"),
        },
      ],
    });
    expect(drafts).toHaveLength(3);
    expect(drafts.map((d) => d.detectionId)).toEqual(["det-1", "det-2", "det-3"]);
    expect(drafts[0].tigerId).toBe("T-001");
    expect(drafts[1].tigerId).toBe("T-003");
    expect(drafts[2].tigerId).toBeNull();
  });

  it("keeps each draft's own detection confidence (no global max)", () => {
    const drafts = planDetections({
      ...base,
      detections: [
        { detectionId: "det-1", tigerId: "T-001", tigerScore: 0.87 },
        { detectionId: "det-2", tigerId: "T-003", tigerScore: 0.51 },
      ],
    });
    expect(drafts.map((d) => d.detectionConfidence)).toEqual([0.87, 0.51]);
  });

  it("retains the bounding box on the draft for traceability", () => {
    const drafts = planDetections({
      ...base,
      detections: [
        {
          detectionId: "det-1",
          tigerId: "T-001",
          tigerScore: 0.87,
          bbox: { x1: 12, y1: 34, x2: 156, y2: 240 },
        },
      ],
    });
    expect(drafts[0].bbox).toEqual({ x1: 12, y1: 34, x2: 156, y2: 240 });
  });

  it("routes unknown and tentative detections to review", () => {
    const drafts = planDetections({
      ...base,
      detections: [
        { detectionId: "det-1", tigerId: null, tigerScore: 0.51 },
        {
          detectionId: "det-2",
          tigerId: "T-003",
          tigerScore: 0.63,
          identification: identification("T-003", 0.67, "possible"),
        },
      ],
    });
    expect(drafts.map((d) => d.reviewRequired)).toEqual([true, true]);
  });

  it("never inherits the model similarity when the saved identity differs", () => {
    const drafts = planDetections({
      ...base,
      detections: [
        {
          detectionId: "det-1",
          tigerId: "T-005", // staff override
          tigerScore: 0.87,
          identification: identification("T-001", 0.86, "confident"),
        },
      ],
    });
    expect(drafts[0].tigerId).toBe("T-005");
    expect(drafts[0].identificationSimilarity).toBeUndefined();
    // The AI prediction is still preserved for the reviewer.
    expect(drafts[0].aiBestMatch).toBe("T-001");
  });
});

describe("buildObservation", () => {
  it("builds a reviewed observation for an identified tiger with similarity", () => {
    const obs = buildObservation({
      cameraId: "CAM-017",
      tigerId: "T-001",
      timestamp: "2026-08-01T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 0.87,
      identificationSimilarity: 0.86,
      imageRef: "trap-0412.jpg",
    });
    expect(obs.tigerId).toBe("T-001");
    expect(obs.visualSimilarity).toBe(0.86);
    expect(obs.reviewed).toBe(true);
    expect(obs.reviewRequired).toBe(false);
    expect(obs.confidence).toBe(0.87);
    expect(obs.imageUrl).toBe("trap-0412.jpg");
  });

  it("preserves the AI best match alongside the identity", () => {
    const obs = buildObservation({
      cameraId: "CAM-017",
      tigerId: "T-005", // staff override
      timestamp: "2026-08-01T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 0.87,
      identificationSimilarity: 0.86,
      aiBestMatch: "T-001",
      imageRef: "trap-0415.jpg",
    });
    // The model's prediction is never overwritten by the human decision.
    expect(obs.aiBestMatch).toBe("T-001");
    expect(obs.tigerId).toBe("T-005");
  });

  it("flags unidentified detections for human review", () => {
    const obs = buildObservation({
      cameraId: "CAM-017",
      tigerId: null,
      timestamp: "2026-08-01T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 0.87,
      imageRef: "trap-0413.jpg",
    });
    expect(obs.reviewed).toBe(false);
    expect(obs.reviewRequired).toBe(true);
    expect(obs.visualSimilarity).toBeUndefined();
  });

  it("keeps a tentative (possible) identity for human review", () => {
    const obs = buildObservation({
      cameraId: "CAM-017",
      tigerId: "T-003",
      timestamp: "2026-08-01T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 0.87,
      identificationSimilarity: 0.67,
      aiBestMatch: "T-003",
      imageRef: "trap-0414.jpg",
      reviewRequired: true,
    });
    // The best-match id + similarity are kept for the reviewer…
    expect(obs.tigerId).toBe("T-003");
    expect(obs.visualSimilarity).toBe(0.67);
    expect(obs.aiBestMatch).toBe("T-003");
    // …but the observation is never auto-confirmed.
    expect(obs.reviewRequired).toBe(true);
    expect(obs.reviewed).toBe(false);
  });

  it("clamps out-of-range confidence values", () => {
    const low = buildObservation({
      cameraId: "CAM-017",
      tigerId: null,
      timestamp: "2026-08-01T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 1.4,
    });
    expect(low.confidence).toBe(1);
  });
});

describe("findDuplicateObservation", () => {
  const existing: Observation[] = [
    {
      id: "OBS-1",
      tigerId: "T-001",
      cameraId: "CAM-017",
      imageUrl: "trap-0412.jpg",
      timestamp: "2026-08-01T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      confidence: 0.87,
      species: "tiger",
      reviewed: true,
      reviewRequired: false,
    },
  ];

  it("detects a duplicate: same camera + tiger + image file", () => {
    const dup = findDuplicateObservation(existing, {
      cameraId: "CAM-017",
      tigerId: "T-001",
      timestamp: "2026-08-02T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 0.87,
      imageRef: "trap-0412.jpg",
    });
    expect(dup?.id).toBe("OBS-1");
  });

  it("does not dedup the same file at a different station", () => {
    expect(
      findDuplicateObservation(existing, {
        cameraId: "CAM-018",
        tigerId: "T-001",
        timestamp: "2026-08-02T10:00:00.000Z",
        latitude: 21.72,
        longitude: 79.3,
        detectionConfidence: 0.87,
        imageRef: "trap-0412.jpg",
      }),
    ).toBeNull();
  });

  it("does not dedup the same file for a different tiger", () => {
    expect(
      findDuplicateObservation(existing, {
        cameraId: "CAM-017",
        tigerId: "T-002",
        timestamp: "2026-08-02T10:00:00.000Z",
        latitude: 21.72,
        longitude: 79.3,
        detectionConfidence: 0.87,
        imageRef: "trap-0412.jpg",
      }),
    ).toBeNull();
  });

  it("never dedups when the draft has no image reference", () => {
    expect(
      findDuplicateObservation(existing, {
        cameraId: "CAM-017",
        tigerId: "T-001",
        timestamp: "2026-08-02T10:00:00.000Z",
        latitude: 21.72,
        longitude: 79.3,
        detectionConfidence: 0.87,
      }),
    ).toBeNull();
  });

  it("dedups per detection box: same image + same box is a duplicate", () => {
    const multi = [
      {
        ...existing[0],
        id: "OBS-A",
        detectionId: "det-1",
      },
      {
        ...existing[0],
        id: "OBS-B",
        detectionId: "det-2",
      },
    ];
    const dup = findDuplicateObservation(multi, {
      cameraId: "CAM-017",
      tigerId: "T-001",
      timestamp: "2026-08-02T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 0.87,
      imageRef: "trap-0412.jpg",
      detectionId: "det-1",
    });
    expect(dup?.id).toBe("OBS-A");
  });

  it("does not collapse two tigers from the same frame (per-box key)", () => {
    const multi = [
      {
        ...existing[0],
        id: "OBS-A",
        detectionId: "det-1",
      },
    ];
    expect(
      findDuplicateObservation(multi, {
        cameraId: "CAM-017",
        tigerId: "T-003",
        timestamp: "2026-08-02T10:00:00.000Z",
        latitude: 21.72,
        longitude: 79.3,
        detectionConfidence: 0.63,
        imageRef: "trap-0412.jpg",
        detectionId: "det-2",
      }),
    ).toBeNull();
  });
});

describe("content-hash dedup (P1)", () => {
  const hashed = [
    {
      ...({
        id: "OBS-H1",
        tigerId: "T-001",
        cameraId: "CAM-017",
        imageUrl: "photo-a.jpg",
        imageHash: "deadbeef",
        timestamp: "2026-08-02T10:00:00.000Z",
        latitude: 21.72,
        longitude: 79.3,
        confidence: 0.87,
        species: "tiger",
        reviewed: true,
        reviewRequired: false,
      } as Observation),
    },
  ];

  it("dedups identical bytes even under a different file name", () => {
    const dup = findDuplicateObservation(hashed, {
      cameraId: "CAM-017",
      tigerId: "T-001",
      timestamp: "2026-08-02T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 0.87,
      imageRef: "renamed-copy.jpg", // different name, same bytes
      imageHash: "deadbeef",
    });
    expect(dup?.id).toBe("OBS-H1");
  });

  it("does not dedup different bytes at the same station", () => {
    expect(
      findDuplicateObservation(hashed, {
        cameraId: "CAM-017",
        tigerId: "T-001",
        timestamp: "2026-08-02T10:00:00.000Z",
        latitude: 21.72,
        longitude: 79.3,
        detectionConfidence: 0.87,
        imageRef: "other-photo.jpg",
        imageHash: "cafebabe",
      }),
    ).toBeNull();
  });

  it("keeps two detections from the same image separate (per-box key)", () => {
    const twoBoxes = [
      { ...hashed[0], id: "OBS-H1", detectionId: "det-1" },
      { ...hashed[0], id: "OBS-H2", tigerId: "T-003", detectionId: "det-2" },
    ];
    expect(
      findDuplicateObservation(twoBoxes, {
        cameraId: "CAM-017",
        tigerId: "T-003",
        timestamp: "2026-08-02T10:00:00.000Z",
        latitude: 21.72,
        longitude: 79.3,
        detectionConfidence: 0.63,
        imageRef: "photo-a.jpg",
        imageHash: "deadbeef",
        detectionId: "det-2",
      })?.id,
    ).toBe("OBS-H2");
  });

  it("buildObservation carries the content hash onto the record", () => {
    const obs = buildObservation({
      cameraId: "CAM-017",
      tigerId: "T-001",
      timestamp: "2026-08-02T10:00:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      detectionConfidence: 0.87,
      identificationSimilarity: 0.86,
      aiBestMatch: "T-001",
      imageRef: "photo-a.jpg",
      imageHash: "deadbeef",
      detectionId: "det-1",
    });
    expect(obs.imageHash).toBe("deadbeef");
    expect(obs.detectionId).toBe("det-1");
  });
});
