import { describe, expect, it } from "vitest";
import type { Alert } from "@/lib/types";
import type { ProcessedImage } from "@/lib/data/types";
import type { ReviewRecord } from "@/lib/types/review";
import { loadMockStore, mockDataStore, resetMockStore } from "./mock-store";

function makeReview(partial?: Partial<ReviewRecord>): ReviewRecord {
  return {
    id: "REV-1",
    observationId: "OBS-REV-1",
    detectionId: "det-1",
    originalAiTigerId: "T-001",
    originalAiSimilarity: 0.67,
    originalAiStatus: "possible",
    humanAction: "ASSIGN_DIFFERENT_TIGER",
    humanSelectedTigerId: "T-002",
    finalStatus: "reassigned",
    reviewTimestamp: "2026-08-16T14:00:00Z",
    reviewerId: "demo-reviewer",
    reason: null,
    ...partial,
  };
}

function makeProcessed(hash: string, partial?: Partial<ProcessedImage>): ProcessedImage {
  return {
    imageHash: hash,
    cameraStationId: null,
    captureTimestamp: "2026-08-15T00:00:00Z",
    processingStatus: "processed",
    result: { verdict: "tiger" },
    ...partial,
  };
}

function makeAlert(): Alert {
  return {
    id: "ALR-T1",
    tigerId: "T-001",
    type: "range_shift",
    severity: "high",
    description: "test alert",
    timestamp: "2026-08-15T00:00:00Z",
    confidence: 0.9,
    status: "open",
  };
}

describe("mock store alert status workflow", () => {
  it("records the full status history across transitions", async () => {
    loadMockStore({ tigers: [], stations: [], observations: [], alerts: [makeAlert()] });
    try {
      const open = await mockDataStore.alerts.list();
      expect(open[0].status).toBe("open");

      await mockDataStore.alerts.updateStatus("ALR-T1", "acknowledged");
      await mockDataStore.alerts.updateStatus("ALR-T1", "under_review");
      await mockDataStore.alerts.updateStatus("ALR-T1", "resolved");

      const updated = (await mockDataStore.alerts.list())[0];
      expect(updated.status).toBe("resolved");
      // created + acknowledged + under_review + resolved
      expect(updated.history?.map((h) => h.status)).toEqual([
        "open",
        "acknowledged",
        "under_review",
        "resolved",
      ]);
      expect(updated.history?.[0].by).toBe("engine");
      expect(updated.history?.[1].by).toBe("demo reviewer (simulated)");
    } finally {
      resetMockStore();
    }
  });

  it("supports dismissing an alert", async () => {
    loadMockStore({ tigers: [], stations: [], observations: [], alerts: [makeAlert()] });
    try {
      await mockDataStore.alerts.updateStatus("ALR-T1", "dismissed");
      const updated = (await mockDataStore.alerts.list())[0];
      expect(updated.status).toBe("dismissed");
      expect(updated.history?.length).toBe(2);
    } finally {
      resetMockStore();
    }
  });

  it("does not append duplicate history when the status is unchanged", async () => {
    loadMockStore({ tigers: [], stations: [], observations: [], alerts: [makeAlert()] });
    try {
      await mockDataStore.alerts.updateStatus("ALR-T1", "open");
      const updated = (await mockDataStore.alerts.list())[0];
      expect(updated.history?.length).toBe(1);
    } finally {
      resetMockStore();
    }
  });
});

describe("mock store review history (P1 audit trail)", () => {
  it("lists all records and filters by observation", async () => {
    resetMockStore();
    try {
      await mockDataStore.reviews.create(makeReview({ id: "REV-1" }));
      await mockDataStore.reviews.create(
        makeReview({ id: "REV-2", observationId: "OBS-OTHER" }),
      );
      expect(await mockDataStore.reviews.list()).toHaveLength(2);
      const forObs = await mockDataStore.reviews.list({ observationId: "OBS-REV-1" });
      expect(forObs.map((r) => r.id)).toEqual(["REV-1"]);
    } finally {
      resetMockStore();
    }
  });

  it("is append-only — a re-review creates a NEW record, never overwrites", async () => {
    resetMockStore();
    try {
      await mockDataStore.reviews.create(makeReview({ id: "REV-1" }));
      await mockDataStore.reviews.create(makeReview({ id: "REV-2" }));
      const history = await mockDataStore.reviews.list({ observationId: "OBS-REV-1" });
      expect(history).toHaveLength(2);
      expect(history.map((r) => r.id)).toEqual(["REV-1", "REV-2"]);
    } finally {
      resetMockStore();
    }
  });
});

describe("mock store processed-image dedup (P1)", () => {
  it("returns null for a never-processed hash", async () => {
    resetMockStore();
    try {
      expect(await mockDataStore.processedImages.getByHash("abc123")).toBeNull();
    } finally {
      resetMockStore();
    }
  });

  it("creates a record and retrieves it by hash", async () => {
    resetMockStore();
    try {
      const created = await mockDataStore.processedImages.create(makeProcessed("hash-1"));
      expect(created.imageHash).toBe("hash-1");
      const got = await mockDataStore.processedImages.getByHash("hash-1");
      expect(got?.result).toEqual({ verdict: "tiger" });
    } finally {
      resetMockStore();
    }
  });

  it("is first-wins: re-processing the same bytes returns the ORIGINAL cached result", async () => {
    resetMockStore();
    try {
      await mockDataStore.processedImages.create(
        makeProcessed("hash-1", { captureTimestamp: "2026-08-15T00:00:00Z" }),
      );
      const second = await mockDataStore.processedImages.create(
        makeProcessed("hash-1", {
          captureTimestamp: "2026-08-16T00:00:00Z",
          result: { verdict: "no_tiger" },
        }),
      );
      // The original cached analysis wins — the newer one is not stored.
      expect(second.captureTimestamp).toBe("2026-08-15T00:00:00Z");
      expect(second.result).toEqual({ verdict: "tiger" });
    } finally {
      resetMockStore();
    }
  });

  it("attaches the camera station once the user picks it at save time", async () => {
    resetMockStore();
    try {
      await mockDataStore.processedImages.create(makeProcessed("hash-1"));
      const updated = await mockDataStore.processedImages.updateStation("hash-1", "CAM-01");
      expect(updated?.cameraStationId).toBe("CAM-01");
      // updateStation on an unknown hash is a no-op.
      expect(await mockDataStore.processedImages.updateStation("nope", "CAM-01")).toBeNull();
    } finally {
      resetMockStore();
    }
  });
});
