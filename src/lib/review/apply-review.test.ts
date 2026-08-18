import { beforeEach, describe, expect, it } from "vitest";
import {
  loadMockStore,
  mockDataStore,
  resetMockStore,
} from "@/lib/data/mock/mock-store";
import type { Alert, CameraStation, Observation, Tiger } from "@/lib/types";
import { applyReview, DEMO_REVIEWER } from "./apply-review";

const STATION: CameraStation = {
  id: "CAM-01",
  name: "Sal Ridge Trail",
  latitude: 21.712,
  longitude: 79.302,
  zone: "Core",
  status: "active",
  habitat: "Teak forest",
  nearVillage: false,
};

const TIGER_A: Tiger = {
  id: "T-001",
  name: "Raj",
  sex: "male",
  status: "active",
  firstSeen: "2025-03-14T00:00:00Z",
  lastSeen: "2026-08-10T00:00:00Z", // older than the review observation
  confidence: 0.8,
};

const TIGER_B: Tiger = {
  id: "T-002",
  name: "Maya",
  sex: "female",
  status: "active",
  firstSeen: "2025-06-02T00:00:00Z",
  lastSeen: "2026-08-10T10:00:00Z", // older than the review observation
  confidence: 0.75,
};

/**
 * A review-flagged observation: the AI tentatively matched T-001 at 67%
 * (possible status) — low enough to require a human decision.
 */
const OBS_TS = "2026-08-15T04:00:00Z";
const OBS_ID = "OBS-REV-1";

function makeObservation(): Observation {
  return {
    id: OBS_ID,
    tigerId: "T-001", // tentative AI assignment
    cameraId: STATION.id,
    timestamp: OBS_TS,
    latitude: STATION.latitude,
    longitude: STATION.longitude,
    confidence: 0.92,
    visualSimilarity: 0.67,
    aiBestMatch: "T-001",
    aiStatus: "possible",
    species: "tiger",
    imageHash: "abc123",
    imageUrl: "/stored/IMG-ABC123.jpg",
    reviewed: false,
    reviewRequired: true,
  };
}

function makeAlert(): Alert {
  return {
    id: "ALR-1",
    tigerId: "T-001",
    type: "low_confidence_match",
    severity: "medium",
    description: "Low-similarity match — human review required.",
    timestamp: OBS_TS,
    confidence: 0.67,
    status: "open",
    relatedObservationId: OBS_ID,
    stationId: STATION.id,
  };
}

beforeEach(() => {
  resetMockStore();
  loadMockStore({
    tigers: [TIGER_A, TIGER_B],
    stations: [STATION],
    observations: [makeObservation()],
    alerts: [makeAlert()],
  });
});

async function store(): Promise<{
  observation: Observation;
  tigers: Record<string, Tiger>;
  alerts: Alert[];
}> {
  const [observation, tigers, alerts] = await Promise.all([
    mockDataStore.observations.list().then((l) => l.find((o) => o.id === OBS_ID)!),
    mockDataStore.tigers.list(),
    mockDataStore.alerts.list(),
  ]);
  return { observation, tigers: Object.fromEntries(tigers.map((t) => [t.id, t])), alerts };
}

describe("applyReview — CONFIRM", () => {
  it("agrees with the AI, records the decision, refreshes the tiger, resolves the alert", async () => {
    const { review, resolvedAlerts } = await applyReview(mockDataStore, {
      observationId: OBS_ID,
      action: "CONFIRM",
      tigerId: "T-001",
    });

    const { observation, tigers, alerts } = await store();
    // Observation outcome
    expect(observation.tigerId).toBe("T-001");
    expect(observation.reviewed).toBe(true);
    expect(observation.reviewRequired).toBe(false);
    expect(observation.humanReviewed).toBe(true);
    // The AI's original prediction is preserved on the observation.
    expect(observation.aiBestMatch).toBe("T-001");
    // The audit record snapshots the AI prediction + the human decision.
    expect(review.observationId).toBe(OBS_ID);
    expect(review.humanAction).toBe("CONFIRM");
    expect(review.finalStatus).toBe("confirmed");
    expect(review.originalAiTigerId).toBe("T-001");
    expect(review.originalAiSimilarity).toBe(0.67);
    expect(review.originalAiStatus).toBe("possible");
    expect(review.humanSelectedTigerId).toBe("T-001");
    expect(review.reviewerId).toBe(DEMO_REVIEWER);
    // The tiger profile is refreshed (observation is newer than lastSeen).
    expect(tigers["T-001"].lastSeen).toBe(OBS_TS);
    // The linked low-confidence alert is resolved.
    expect(alerts.find((a) => a.id === "ALR-1")?.status).toBe("resolved");
    expect(resolvedAlerts).toBe(1);
  });
});

describe("applyReview — ASSIGN_DIFFERENT_TIGER", () => {
  it("reassigns to another known tiger while preserving the AI prediction", async () => {
    const { review } = await applyReview(mockDataStore, {
      observationId: OBS_ID,
      action: "ASSIGN_DIFFERENT_TIGER",
      tigerId: "T-002",
    });

    const { observation, tigers } = await store();
    // Human's choice wins on the observation…
    expect(observation.tigerId).toBe("T-002");
    // …but the AI prediction is NEVER overwritten.
    expect(observation.aiBestMatch).toBe("T-001");
    // Audit trail shows both sides of the story.
    expect(review.originalAiTigerId).toBe("T-001");
    expect(review.humanSelectedTigerId).toBe("T-002");
    expect(review.humanAction).toBe("ASSIGN_DIFFERENT_TIGER");
    expect(review.finalStatus).toBe("reassigned");
    // Only the chosen tiger's profile is touched.
    expect(tigers["T-002"].lastSeen).toBe(OBS_TS);
    expect(tigers["T-001"].lastSeen).toBe(TIGER_A.lastSeen);
  });
});

describe("applyReview — MARK_NEW_INDIVIDUAL", () => {
  it("ENROLLS a new individual: allocates T-XXX, persists the Tiger record and attaches the observation", async () => {
    const { review, newTigerId } = await applyReview(mockDataStore, {
      observationId: OBS_ID,
      action: "MARK_NEW_INDIVIDUAL",
    });

    const { observation, tigers } = await store();
    // The observation is attached to a REAL, persistent new identity —
    // never left as tigerId=null.
    expect(newTigerId).toBe("T-003"); // next id after T-001/T-002
    expect(observation.tigerId).toBe("T-003");
    expect(observation.aiBestMatch).toBe("T-001"); // AI prediction preserved
    // The new individual is a full catalogue record, queryable for future
    // identification.
    const enrolled = tigers["T-003"];
    expect(enrolled).toBeDefined();
    expect(enrolled.id).toBe("T-003");
    expect(enrolled.firstSeen).toBe(OBS_TS);
    expect(enrolled.lastSeen).toBe(OBS_TS);
    expect(enrolled.humanEnrolled).toBe(true);
    expect(enrolled.confidence).toBe(0.67); // the human-confirmed similarity
    expect(enrolled.referenceImageHash).toBe("abc123");
    expect(enrolled.referenceImageUrl).toBe("/stored/IMG-ABC123.jpg");
    // The decision record names the enrolled individual.
    expect(review.humanAction).toBe("MARK_NEW_INDIVIDUAL");
    expect(review.finalStatus).toBe("new_individual");
    expect(review.humanSelectedTigerId).toBe("T-003");
    // No EXISTING profile is touched.
    expect(tigers["T-001"].lastSeen).toBe(TIGER_A.lastSeen);
    expect(tigers["T-002"].lastSeen).toBe(TIGER_B.lastSeen);
  });

  it("allocates monotonically past any gaps — an id is never reissued", async () => {
    // Seed the catalogue with T-005 (gap at T-003/T-004) — next is T-006.
    await mockDataStore.tigers.upsert({ ...TIGER_B, id: "T-005" });
    const { newTigerId } = await applyReview(mockDataStore, {
      observationId: OBS_ID,
      action: "MARK_NEW_INDIVIDUAL",
    });
    expect(newTigerId).toBe("T-006");
  });
});

describe("applyReview — NOT_A_TIGER", () => {
  it("marks the observation as not a tiger without touching any profile", async () => {
    const { review } = await applyReview(mockDataStore, {
      observationId: OBS_ID,
      action: "NOT_A_TIGER",
    });

    const { observation, tigers } = await store();
    expect(observation.tigerId).toBeNull();
    expect(observation.species).toBe("other");
    expect(observation.reviewed).toBe(true);
    expect(observation.aiBestMatch).toBe("T-001"); // AI result preserved
    expect(review.humanAction).toBe("NOT_A_TIGER");
    expect(review.finalStatus).toBe("not_a_tiger");
    expect(tigers["T-001"].lastSeen).toBe(TIGER_A.lastSeen);
  });
});

describe("applyReview — DISMISS", () => {
  it("leaves the queue without changing identity and without touching profiles", async () => {
    const { review } = await applyReview(mockDataStore, {
      observationId: OBS_ID,
      action: "DISMISS",
    });

    const { observation, tigers } = await store();
    // Identity untouched — dismissal means "no action needed".
    expect(observation.tigerId).toBe("T-001");
    expect(observation.reviewRequired).toBe(false);
    expect(observation.reviewed).toBe(true);
    expect(observation.humanReviewed).toBe(true);
    expect(review.humanAction).toBe("DISMISS");
    expect(review.finalStatus).toBe("dismissed");
    expect(review.humanSelectedTigerId).toBeNull();
    expect(tigers["T-001"].lastSeen).toBe(TIGER_A.lastSeen);
  });
});

describe("applyReview — audit trail guarantees", () => {
  it("appends a NEW record on re-review — the complete history survives", async () => {
    await applyReview(mockDataStore, { observationId: OBS_ID, action: "CONFIRM", tigerId: "T-001" });
    // Re-open the same observation and review it again with a different outcome.
    await mockDataStore.observations.update(OBS_ID, { reviewRequired: true, reviewed: false });
    await applyReview(mockDataStore, {
      observationId: OBS_ID,
      action: "ASSIGN_DIFFERENT_TIGER",
      tigerId: "T-002",
    });

    const history = await mockDataStore.reviews.list({ observationId: OBS_ID });
    expect(history).toHaveLength(2);
    expect(history[0].humanAction).toBe("CONFIRM");
    expect(history[1].humanAction).toBe("ASSIGN_DIFFERENT_TIGER");
    // Both records preserve the SAME original AI prediction.
    for (const record of history) {
      expect(record.originalAiTigerId).toBe("T-001");
      expect(record.originalAiSimilarity).toBe(0.67);
      expect(record.originalAiStatus).toBe("possible");
    }
  });

  it("never overwrites the AI prediction across any action", async () => {
    for (const action of [
      { action: "CONFIRM" as const, tigerId: "T-001" },
      { action: "ASSIGN_DIFFERENT_TIGER" as const, tigerId: "T-002" },
      { action: "MARK_NEW_INDIVIDUAL" as const },
      { action: "NOT_A_TIGER" as const },
      { action: "DISMISS" as const },
    ]) {
      await applyReview(mockDataStore, { observationId: OBS_ID, ...action });
      const { observation } = await store();
      expect(observation.aiBestMatch).toBe("T-001");
      expect(observation.visualSimilarity).toBe(0.67);
      expect(observation.aiStatus).toBe("possible");
    }
  });
});

describe("applyReview — validation (only valid actions touch data)", () => {
  it("throws when CONFIRM has no tiger", async () => {
    await expect(
      applyReview(mockDataStore, { observationId: OBS_ID, action: "CONFIRM", tigerId: null }),
    ).rejects.toThrow(/requires a tiger/);
  });

  it("throws when ASSIGN_DIFFERENT_TIGER has no tiger", async () => {
    await expect(
      applyReview(mockDataStore, { observationId: OBS_ID, action: "ASSIGN_DIFFERENT_TIGER" }),
    ).rejects.toThrow(/requires a tiger/);
  });

  it("throws on an unknown action", async () => {
    await expect(
      applyReview(mockDataStore, {
        observationId: OBS_ID,
        action: "SEND_TO_POLICE" as never,
      }),
    ).rejects.toThrow(/invalid review action/i);
  });

  it("throws on a missing observation", async () => {
    await expect(
      applyReview(mockDataStore, { observationId: "OBS-NOPE", action: "DISMISS" }),
    ).rejects.toThrow(/observation not found/i);
  });

  it("does not mutate anything when the action is invalid", async () => {
    await applyReview(mockDataStore, {
      observationId: OBS_ID,
      action: "NOT_A_REAL_ACTION" as never,
    }).catch(() => undefined);
    const { observation, tigers } = await store();
    expect(observation.reviewRequired).toBe(true); // still in the queue
    expect(observation.reviewed).toBe(false);
    expect(tigers["T-001"].lastSeen).toBe(TIGER_A.lastSeen);
    expect(await mockDataStore.reviews.list()).toHaveLength(0);
  });
});
