import { describe, expect, it } from "vitest";
import { deriveBatchOutcome, type BatchAnalysisInput } from "./processor";

function analysis(over: Partial<BatchAnalysisInput> = {}): BatchAnalysisInput {
  return {
    verdict: "tiger",
    engine: "yolo-vit-ensemble",
    quality: { usable: true },
    detections: [
      { verification: { status: "tiger" } },
      { verification: { status: "tiger" } },
    ],
    identification: {
      bestMatch: "T-001",
      similarity: 0.86,
      status: "confident",
    },
    ...over,
  };
}

describe("deriveBatchOutcome (real mode)", () => {
  it("short-circuits a quality-filtered image — no observation", () => {
    const o = deriveBatchOutcome(analysis({ quality: { usable: false } }));
    expect(o.verdict).toBe("quality_filtered");
    expect(o.createObservation).toBe(false);
    expect(o.tigerCount).toBe(0);
  });

  it("reports no tiger when no box is ViT-verified", () => {
    const o = deriveBatchOutcome(
      analysis({
        detections: [{ verification: { status: "rejected" } }],
        identification: undefined,
      }),
    );
    expect(o.verdict).toBe("no_tiger");
    expect(o.createObservation).toBe(false);
    expect(o.tigerCount).toBe(0);
  });

  it("assigns a confident match without review", () => {
    const o = deriveBatchOutcome(analysis());
    expect(o.tigerId).toBe("T-001");
    expect(o.similarity).toBe(0.86);
    expect(o.outcomeStatus).toBe("confident");
    expect(o.reviewRequired).toBe(false);
    expect(o.createObservation).toBe(true);
  });

  it("keeps a possible match tentative (assigned id + review required)", () => {
    const o = deriveBatchOutcome(
      analysis({
        identification: { bestMatch: "T-003", similarity: 0.67, status: "possible" },
      }),
    );
    expect(o.tigerId).toBe("T-003");
    expect(o.outcomeStatus).toBe("possible");
    expect(o.reviewRequired).toBe(true);
    expect(o.createObservation).toBe(true);
  });

  it("never auto-assigns an unknown individual", () => {
    const o = deriveBatchOutcome(
      analysis({
        identification: { bestMatch: null, similarity: 0.41, status: "unknown" },
      }),
    );
    expect(o.tigerId).toBeNull();
    expect(o.similarity).toBeNull();
    expect(o.outcomeStatus).toBe("unknown");
    expect(o.reviewRequired).toBe(true);
    expect(o.createObservation).toBe(true);
  });

  it("flags an unavailable identification for review but still records the tiger", () => {
    const o = deriveBatchOutcome(
      analysis({
        identification: {
          bestMatch: null,
          similarity: 0,
          status: "unavailable",
        },
      }),
    );
    expect(o.tigerId).toBeNull();
    expect(o.outcomeStatus).toBe("unavailable");
    expect(o.reviewRequired).toBe(true);
    expect(o.createObservation).toBe(true);
  });

  it("counts multiple verified detections independently", () => {
    const o = deriveBatchOutcome(analysis());
    expect(o.tigerCount).toBe(2);
  });

  it("handles the ViT-classifier fallback path (no boxes): tiger → review", () => {
    const o = deriveBatchOutcome(
      analysis({
        engine: "vit-classifier",
        detections: undefined,
        identification: undefined,
      }),
    );
    expect(o.verdict).toBe("tiger");
    expect(o.tigerId).toBeNull();
    expect(o.outcomeStatus).toBe("unavailable");
    expect(o.reviewRequired).toBe(true);
    expect(o.createObservation).toBe(true);
  });

  it("handles the ViT-classifier fallback path: no tiger → nothing", () => {
    const o = deriveBatchOutcome(
      analysis({
        engine: "vit-classifier",
        verdict: "none",
        detections: undefined,
        identification: undefined,
      }),
    );
    expect(o.verdict).toBe("no_tiger");
    expect(o.createObservation).toBe(false);
  });

  it("MODEL FAILURE ≠ TIGER — a failed engine never becomes an observation", () => {
    const o = deriveBatchOutcome(
      analysis({
        engine: "unavailable",
        verdict: "none",
        detections: [],
        identification: undefined,
      }),
    );
    expect(o.verdict).toBe("no_tiger");
    expect(o.tigerId).toBeNull();
    expect(o.outcomeStatus).toBe("none");
    expect(o.reviewRequired).toBe(false);
    expect(o.createObservation).toBe(false);
  });
});
