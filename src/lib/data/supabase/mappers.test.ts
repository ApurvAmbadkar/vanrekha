import { describe, expect, it } from "vitest";
import type { Tiger } from "@/lib/types";
import {
  alertToRow,
  observationToRow,
  partialObservationToRow,
  processedImageToRow,
  reviewRecordToRow,
  rowToAlert,
  rowToObservation,
  rowToProcessedImage,
  rowToReviewRecord,
  rowToStation,
  rowToTiger,
  stationToRow,
  tigerToRow,
} from "./mappers";

describe("tiger mappers", () => {
  it("round-trips a full tiger", () => {
    const tiger: Tiger = {
      id: "T-001",
      name: "Raj",
      stripeEmbedding: [0.1, 0.2, 0.3],
      confidence: 0.92,
      firstSeen: "2026-06-15T04:12:00.000Z",
      lastSeen: "2026-08-14T18:03:00.000Z",
      sex: "male",
      status: "active",
      notes: "Large male, right ear notch.",
    };
    expect(rowToTiger(tigerToRow(tiger))).toEqual(tiger);
  });

  it("maps missing optionals to null and back to undefined", () => {
    const tiger = {
      id: "T-002",
      name: "Maya",
      confidence: 0.8,
      firstSeen: "2026-06-20T04:12:00.000Z",
      lastSeen: "2026-08-10T18:03:00.000Z",
      sex: "female",
      status: "active",
    } as const;
    const row = tigerToRow(tiger);
    expect(row.stripe_embedding).toBeNull();
    expect(row.notes).toBeNull();
    const back = rowToTiger(row);
    expect(back.stripeEmbedding).toBeUndefined();
    expect(back.notes).toBeUndefined();
  });
});

describe("station mappers", () => {
  it("round-trips a station with habitat and nearVillage", () => {
    const station = {
      id: "CAM-01",
      name: "Core North Gate",
      latitude: 21.72,
      longitude: 79.3,
      zone: "Core",
      status: "active",
      habitat: "Sal forest",
      nearVillage: false,
    } as const;
    expect(rowToStation(stationToRow(station))).toEqual(station);
  });

  it("defaults missing optionals when mapping to rows", () => {
    const row = stationToRow({
      id: "CAM-02",
      name: "West Settlement Fringe",
      latitude: 21.65,
      longitude: 79.26,
      zone: "Village-adjacent",
      status: "active",
    });
    expect(row.habitat).toBeNull();
    expect(row.near_village).toBe(false);
  });
});

describe("observation mappers", () => {
  it("round-trips a tiger observation", () => {
    const observation = {
      id: "OBS-001",
      tigerId: "T-001",
      cameraId: "CAM-01",
      imageUrl: "https://example.com/img.jpg",
      imageHash: "deadbeef",
      detectionId: "det-1",
      timestamp: "2026-08-14T18:03:00.000Z",
      latitude: 21.72,
      longitude: 79.3,
      confidence: 0.96,
      visualSimilarity: 0.91,
      aiBestMatch: "T-001",
      aiStatus: "confident",
      species: "tiger",
      reviewed: false,
      reviewRequired: false,
    } as const;
    expect(rowToObservation(observationToRow(observation))).toEqual(observation);
  });

  it("partial patch only touches the provided fields", () => {
    const row = partialObservationToRow({
      tigerId: "T-009",
      reviewed: true,
      reviewRequired: false,
    });
    expect(row).toEqual({
      tiger_id: "T-009",
      reviewed: true,
      review_required: false,
    });
    // Optional columns not in the patch must not be nulled out.
    expect(row).not.toHaveProperty("visual_similarity");
    expect(row).not.toHaveProperty("ai_best_match");
    expect(row).not.toHaveProperty("image_url");
    expect(row).not.toHaveProperty("confidence");
  });

  it("round-trips a non-tiger observation without identification", () => {
    const observation = {
      id: "OBS-002",
      tigerId: null,
      cameraId: "CAM-03",
      timestamp: "2026-07-01T06:00:00.000Z",
      latitude: 21.66,
      longitude: 79.29,
      confidence: 0.88,
      species: "deer",
      reviewed: true,
      reviewRequired: false,
    } as const;
    const back = rowToObservation(observationToRow(observation));
    expect(back).toEqual(observation);
    expect(back.visualSimilarity).toBeUndefined();
    expect(back.aiBestMatch).toBeUndefined();
  });
});

describe("alert mappers", () => {
  it("round-trips an alert with a location", () => {
    const alert = {
      id: "AL-001",
      tigerId: "T-001",
      type: "range_shift",
      severity: "high",
      description: "Moved 6.6 km outside home range.",
      timestamp: "2026-08-16T05:00:00.000Z",
      confidence: 0.9,
      status: "open",
      relatedObservationId: "OBS-001",
      stationId: "CAM-26",
      location: { latitude: 21.63, longitude: 79.33 },
    } as const;
    expect(rowToAlert(alertToRow(alert))).toEqual(alert);
  });

  it("leaves location undefined when columns are null", () => {
    const alert = {
      id: "AL-002",
      tigerId: null,
      type: "new_station",
      severity: "low",
      description: "New station active.",
      timestamp: "2026-08-15T05:00:00.000Z",
      confidence: 1,
      status: "resolved",
    } as const;
    const back = rowToAlert(alertToRow(alert));
    expect(back.location).toBeUndefined();
    expect(back.tigerId).toBeNull();
  });
});

describe("review-record mappers (P1 audit trail)", () => {
  it("round-trips a full review decision record", () => {
    const record = {
      id: "REV-001",
      observationId: "OBS-001",
      detectionId: "det-1",
      originalAiTigerId: "T-003",
      originalAiSimilarity: 0.67,
      originalAiStatus: "possible",
      humanAction: "ASSIGN_DIFFERENT_TIGER",
      humanSelectedTigerId: "T-001",
      finalStatus: "reassigned",
      reviewTimestamp: "2026-08-16T14:00:00.000Z",
      reviewerId: "demo-reviewer",
      reason: "Stripe pattern matches Raj better.",
    } as const;
    expect(rowToReviewRecord(reviewRecordToRow(record))).toEqual(record);
  });

  it("maps a NOT_A_TIGER decision with no tiger", () => {
    const record = {
      id: "REV-002",
      observationId: "OBS-002",
      detectionId: null,
      originalAiTigerId: "T-004",
      originalAiSimilarity: 0.61,
      originalAiStatus: "possible",
      humanAction: "NOT_A_TIGER",
      humanSelectedTigerId: null,
      finalStatus: "not_a_tiger",
      reviewTimestamp: "2026-08-16T15:00:00.000Z",
      reviewerId: "demo-reviewer",
      reason: null,
    } as const;
    const row = reviewRecordToRow(record);
    expect(row.human_selected_tiger_id).toBeNull();
    expect(rowToReviewRecord(row)).toEqual(record);
  });
});

describe("processed-image mappers (P1)", () => {
  it("round-trips a processed image with its cached JSON result", () => {
    const record = {
      imageHash: "deadbeef",
      cameraStationId: null,
      captureTimestamp: "2026-08-16T12:00:00.000Z",
      processingStatus: "processed",
      result: {
        verdict: "tiger",
        tigerScore: 0.87,
        detections: [{ bbox: { x1: 1, y1: 2, x2: 3, y2: 4 } }],
      },
    } as const;
    expect(rowToProcessedImage(processedImageToRow(record))).toEqual(record);
  });

  it("preserves a station attachment and deep result", () => {
    const record = {
      imageHash: "cafebabe",
      cameraStationId: "CAM-01",
      captureTimestamp: "2026-08-16T12:30:00.000Z",
      processingStatus: "processed",
      result: { nested: { list: [1, 2, 3] } },
    } as const;
    const back = rowToProcessedImage(processedImageToRow(record));
    expect(back.cameraStationId).toBe("CAM-01");
    expect(back.result).toEqual({ nested: { list: [1, 2, 3] } });
  });

  it("carries the persistence fields through the __meta envelope without polluting the cached result", () => {
    const record = {
      imageHash: "feedface",
      cameraStationId: "CAM-02",
      captureTimestamp: "2026-08-17T04:00:00.000Z",
      processedAt: "2026-08-17T04:00:05.000Z",
      fileName: "CAM-02_2026-08-17T04-00-00.jpg",
      storagePath: "IMG-FEEDFACE0001.jpg",
      runId: "REAL-20260817040000-1",
      processingStatus: "processed",
      result: { verdict: "tiger", tigerScore: 0.9 },
    } as const;
    const row = processedImageToRow(record);
    // The envelope lives in the JSONB blob, not the analysis itself.
    expect((row.result as { __meta: unknown }).__meta).toEqual({
      processedAt: "2026-08-17T04:00:05.000Z",
      fileName: "CAM-02_2026-08-17T04-00-00.jpg",
      storagePath: "IMG-FEEDFACE0001.jpg",
      runId: "REAL-20260817040000-1",
    });
    const back = rowToProcessedImage(row);
    expect(back).toEqual({ ...record });
    // The consumed analysis is clean — no __meta leaks out.
    expect(back.result).toEqual({ verdict: "tiger", tigerScore: 0.9 });
  });

  it("keeps legacy rows (no envelope) working", () => {
    const row = {
      image_hash: "deadbeef",
      camera_station_id: null,
      capture_timestamp: "2026-08-16T12:00:00.000Z",
      processing_status: "processed" as const,
      result: { verdict: "no_tiger" },
    };
    const back = rowToProcessedImage(row);
    expect(back.storagePath).toBeUndefined();
    expect(back.result).toEqual({ verdict: "no_tiger" });
  });
});
